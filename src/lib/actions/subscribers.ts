"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canAnonymize, canEditSubscribers, getMembership, getUser } from "@/lib/dal";
import { adminClient } from "@/lib/supabase/admin";
import { deleteCustomer } from "@/lib/stripe";
import { isLocale } from "@/i18n/routing";
import { statusSchema, uuidSchema } from "@/lib/validation";
import { z } from "zod";
import { stripeLive } from "@/lib/server-env";

// Actions sensibles : rôle vérifié ici ET par la RLS ; chaque action est journalisée (LOG-01).
export async function setStatus(fd: FormData) {
  const id = uuidSchema.safeParse(fd.get("id"));
  const status = statusSchema.safeParse(fd.get("status"));
  const locale = fd.get("locale");
  if (!id.success || !status.success || !isLocale(locale)) return;
  const m = await getMembership();
  if (!m || !canEditSubscribers(m.role)) return;
  const supabase = await createClient();
  const { data } = await supabase.from("subscribers").update({ status: status.data }).eq("id", id.data).eq("tenant_id", m.tenant.id).is("anonymized_at", null).select("id");
  if (data?.length) await supabase.rpc("log_action", { tid: m.tenant.id, act: `subscriber.${status.data}`, tgt: id.data });
  revalidatePath(`/${locale}/app/subscribers/${id.data}`);
}

export async function saveNote(fd: FormData) {
  const id = uuidSchema.safeParse(fd.get("id"));
  const note = z.string().max(1000).safeParse(fd.get("note") ?? "");
  const locale = fd.get("locale");
  if (!id.success || !note.success || !isLocale(locale)) return;
  const m = await getMembership();
  if (!m || !canEditSubscribers(m.role)) return;
  const supabase = await createClient();
  await supabase.from("subscribers").update({ note: note.data }).eq("id", id.data).eq("tenant_id", m.tenant.id).is("anonymized_at", null);
  revalidatePath(`/${locale}/app/subscribers/${id.data}`);
}

export type AnonymizeState = { error?: "generic" | "stripe" | "other" } | undefined;

/**
 * Droit à l'effacement (RGPD), définitif. Stripe d'abord : si Stripe ne répond pas, rien n'est effacé et on peut réessayer,
 * alors que l'inverse laisserait des prélèvements courir sur une personne devenue introuvable.
 */
export async function anonymize(_: AnonymizeState, fd: FormData): Promise<AnonymizeState> {
  const id = uuidSchema.safeParse(fd.get("id"));
  const locale = fd.get("locale");
  if (!id.success || !isLocale(locale) || fd.get("sure") !== "on") return { error: "generic" };
  const [m, user] = await Promise.all([getMembership(), getUser()]);
  if (!m || !user || !canAnonymize(m.role)) return { error: "generic" };
  const db = adminClient();
  const { data } = await db.from("subscribers").select("stripe_customer_id, stripe_subscription_id").eq("id", id.data).eq("tenant_id", m.tenant.id).is("anonymized_at", null).maybeSingle();
  const s = data as { stripe_customer_id: string | null; stripe_subscription_id: string | null } | null;
  if (!s) return { error: "generic" };
  if (s.stripe_customer_id) {
    try {
      const { data: acc } = await db.from("stripe_accounts").select("account_id").eq("tenant_id", m.tenant.id).eq("livemode", stripeLive()).maybeSingle();
      const account = (acc as { account_id: string } | null)?.account_id;
      if (!account) return { error: "stripe" };
      if ((await deleteCustomer(s.stripe_customer_id, s.stripe_subscription_id, account)) === "other_subscription") return { error: "other" };
    } catch (e) {
      console.error("anonymize: stripe failed", e instanceof Error ? e.name : "unknown"); // jamais l'identité de la personne
      return { error: "stripe" };
    }
  }
  const { data: done, error } = await db.rpc("anonymize_subscriber", { p_tenant: m.tenant.id, p_subscriber: id.data, p_actor: user.id } as never);
  if (error || !done) return { error: "generic" };
  revalidatePath(`/${locale}/app`, "layout");
}
