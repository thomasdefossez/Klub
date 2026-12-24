"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { getMembership, requireUser } from "@/lib/dal";
import { billingLive, billingOpen, paymentMethodUrl } from "@/lib/klubo-billing";
import { createClient } from "@/lib/supabase/server";

export type OptionActionState = { error?: "ownerOnly" | "closed" | "noMethod" | "changed" | "needsPrint" | "generic" } | undefined;
const keySchema = z.enum(["institutions", "segments", "assistant", "tickets", "print", "delivery", "onboarding"]);

// La base revérifie tout : rôle de propriétaire, option en vente, prix affiché, moyen de paiement.
async function owner(fd: FormData) {
  const l = fd.get("locale");
  const locale = isLocale(l) ? l : defaultLocale;
  const user = await requireUser(locale);
  const m = await getMembership();
  return { locale, user, tenant: m?.role === "owner" ? m.tenant : null };
}

export async function addPaymentMethod(_: OptionActionState, fd: FormData): Promise<OptionActionState> {
  const { locale, user, tenant } = await owner(fd);
  if (!tenant || !user.email) return { error: "ownerOnly" };
  if (!billingOpen()) return { error: "closed" };
  let url: string;
  try {
    url = await paymentMethodUrl({ tenantId: tenant.id, name: tenant.name, email: user.email, locale });
  } catch (e) {
    console.error("klubo billing: setup failed", e instanceof Error ? e.name : "unknown");
    return { error: "generic" };
  }
  redirect(url);
}

export async function activateOption(_: OptionActionState, fd: FormData): Promise<OptionActionState> {
  const { locale, tenant } = await owner(fd);
  if (!tenant) return { error: "ownerOnly" };
  if (!billingOpen()) return { error: "closed" };
  const key = keySchema.safeParse(fd.get("key"));
  const price = z.coerce.number().int().positive().safeParse(fd.get("price"));
  if (!key.success || !price.success) return { error: "generic" };
  const supabase = await createClient();
  // Une carte enregistrée en mode test ne vaut rien en mode réel
  const { data: b } = await supabase.from("klubo_billing").select("method_label, livemode").eq("tenant_id", tenant.id).maybeSingle();
  if (!b?.method_label || b.livemode !== billingLive()) return { error: "noMethod" };
  const { error } = await supabase.rpc("option_activate", { p_tenant: tenant.id, p_option: key.data, p_price: price.data });
  revalidatePath(`/${locale}/app`, "layout");
  if (error) return { error: error.message === "no payment method" ? "noMethod" : error.message === "needs print" ? "needsPrint" : /price changed|not for sale/.test(error.message) ? "changed" : "generic" };
  redirect(`/${locale}/app/account?n=on`);
}

export async function setOptionEnding(_: OptionActionState, fd: FormData): Promise<OptionActionState> {
  const { locale, tenant } = await owner(fd);
  if (!tenant) return { error: "ownerOnly" };
  const key = keySchema.safeParse(fd.get("key"));
  if (!key.success) return { error: "generic" };
  const ending = fd.get("ending") === "1";
  const supabase = await createClient();
  const { error } = await supabase.rpc("option_set_ending", { p_tenant: tenant.id, p_option: key.data, p_ending: ending });
  if (error) return { error: error.message === "needs print" ? "needsPrint" : "generic" };
  revalidatePath(`/${locale}/app`, "layout");
  redirect(`/${locale}/app/account?n=${ending ? "stop" : "keep"}`);
}
