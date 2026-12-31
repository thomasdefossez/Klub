"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { canAnonymize, canEditSubscribers, getMembership, getUser } from "@/lib/dal";
import { adminClient } from "@/lib/supabase/admin";
import { deleteCustomer, stripe } from "@/lib/stripe";
import { isLocale } from "@/i18n/routing";
import { statusSchema, uuidSchema } from "@/lib/validation";
import { z } from "zod";
import { stripeAccountOf } from "@/lib/reader-account";
import { endPause, readPause } from "@/lib/reader-pause";
import { cancelAll, decide } from "@/lib/paypal-billing";
import { forgetReader, setSubscription } from "@/lib/stancer-billing";
import { applyToStripe } from "@/lib/subscription-status";

// Actions sensibles : rôle vérifié ici ET par la RLS ; chaque action est journalisée (LOG-01).

/**
 * Suspendre, résilier ou réactiver. Un abonné qui paie par Stripe est d'abord modifié chez Stripe : si Stripe refuse,
 * rien ne change dans Klubo, sinon la personne perdrait l'accès tout en restant prélevée.
 */
export async function setStatus(fd: FormData) {
  const id = uuidSchema.safeParse(fd.get("id"));
  const status = statusSchema.safeParse(fd.get("status"));
  const locale = fd.get("locale");
  if (!id.success || !status.success || !isLocale(locale)) return;
  const m = await getMembership();
  if (!m || !canEditSubscribers(m.role)) return;
  const path = `/${locale}/app/subscribers/${id.data}`;
  const supabase = await createClient();
  const { data: s } = await supabase.from("subscribers").select("stripe_subscription_id, paypal_subscription_id, stancer_subscription_id").eq("id", id.data).eq("tenant_id", m.tenant.id).is("anonymized_at", null).maybeSingle();
  if (!s) return;

  // En pause à sa demande : le média peut seulement résilier. Réactiver ferait payer la personne avant la date annoncée.
  const pause = await readPause(id.data);
  if (pause && status.data !== "cancelled") redirect(path);
  if (pause) {
    try {
      await endPause(pause, await stripeAccountOf(m.tenant.id), true);
    } catch (e) {
      console.error("subscriber status: pause failed", e instanceof Error ? e.message : "unknown");
      redirect(`${path}?n=${pause.provider}`);
    }
  }

  let saved: string = status.data;
  let cancelAtEnd = false;
  let notice = "";
  const sub = s.stripe_subscription_id as string | null;
  if (sub) {
    try {
      const account = await stripeAccountOf(m.tenant.id);
      const r = account ? await applyToStripe(stripe(), account, sub, status.data) : null;
      if (!r) notice = "stripe";
      else if (r === "ended") {
        saved = "cancelled";
        if (status.data !== "cancelled") notice = "ended";
      } else ({ status: saved, cancelAtEnd } = r);
    } catch (e) {
      console.error("subscriber status: stripe failed", e instanceof Error ? e.name : "unknown"); // jamais l'identité de la personne
      notice = "stripe";
    }
  }
  // Payé par PayPal : même règle, PayPal d'abord
  const paypal = s.paypal_subscription_id as string | null;
  if (paypal && notice !== "stripe") {
    try {
      const r = await decide(m.tenant.id, paypal, status.data);
      if (r !== "ended") {
        ({ status: saved, cancelAtEnd } = r);
        notice = "";
      } else if (!sub) {
        saved = "cancelled";
        if (status.data !== "cancelled") notice = "ended";
      }
    } catch (e) {
      console.error("subscriber status: paypal failed", e instanceof Error ? e.message : "unknown");
      notice = "paypal";
    }
  }
  // Payé par Stancer : même règle, mais Klubo tient lui-même l'abonnement
  const stancer = s.stancer_subscription_id as string | null;
  if (stancer && notice !== "stripe" && notice !== "paypal") {
    try {
      const r = await setSubscription(m.tenant.id, stancer, status.data);
      if (r) {
        saved = r;
        cancelAtEnd = status.data === "cancelled" && r === "active";
        notice = "";
      } else if (!sub && !paypal) {
        saved = "cancelled";
        if (status.data !== "cancelled") notice = "ended";
      }
    } catch (e) {
      console.error("subscriber status: stancer failed", e instanceof Error ? e.message : "unknown");
      notice = "stancer";
    }
  }
  if (notice !== "stripe" && notice !== "paypal" && notice !== "stancer") {
    const { data } = await supabase.from("subscribers").update({ status: saved }).eq("id", id.data).eq("tenant_id", m.tenant.id).is("anonymized_at", null).select("id");
    if (data?.length) {
      // Date de fin : écrite par le serveur seul. Le webhook confirmera.
      if (sub || paypal || stancer) await adminClient().from("subscribers").update({ cancel_at_period_end: cancelAtEnd } as never).eq("id", id.data).eq("tenant_id", m.tenant.id);
      if (!notice) await supabase.rpc("log_action", { tid: m.tenant.id, act: cancelAtEnd && status.data === "cancelled" ? "subscriber.cancel_planned" : `subscriber.${status.data}`, tgt: id.data });
    }
  }
  revalidatePath(path);
  redirect(notice ? `${path}?n=${notice}` : path);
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

export type AnonymizeState = { error?: "generic" | "stripe" | "paypal" | "stancer" | "other" } | undefined;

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
  const { data } = await db.from("subscribers").select("email, stripe_customer_id, stripe_subscription_id").eq("id", id.data).eq("tenant_id", m.tenant.id).is("anonymized_at", null).maybeSingle();
  const s = data as { email: string; stripe_customer_id: string | null; stripe_subscription_id: string | null } | null;
  if (!s) return { error: "generic" };
  if (s.stripe_customer_id) {
    try {
      const account = await stripeAccountOf(m.tenant.id);
      if (!account) return { error: "stripe" };
      if ((await deleteCustomer(s.stripe_customer_id, s.stripe_subscription_id, account)) === "other_subscription") return { error: "other" };
    } catch (e) {
      console.error("anonymize: stripe failed", e instanceof Error ? e.name : "unknown"); // jamais l'identité de la personne
      return { error: "stripe" };
    }
  }
  try {
    await cancelAll(m.tenant.id, id.data);
  } catch (e) {
    console.error("anonymize: paypal failed", e instanceof Error ? e.message : "unknown");
    return { error: "paypal" };
  }
  try {
    await forgetReader(m.tenant.id, id.data, s.email);
  } catch (e) {
    console.error("anonymize: stancer failed", e instanceof Error ? e.message : "unknown");
    return { error: "stancer" };
  }
  const { data: done, error } = await db.rpc("anonymize_subscriber", { p_tenant: m.tenant.id, p_subscriber: id.data, p_actor: user.id } as never);
  if (error || !done) return { error: "generic" };
  revalidatePath(`/${locale}/app`, "layout");
}
