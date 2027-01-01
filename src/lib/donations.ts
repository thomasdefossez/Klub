import "server-only";
import type Stripe from "stripe";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { emailConfigured, sendEmail } from "@/lib/email";
import { donatedMail, mailMoney, mailTexts, renderMail } from "@/lib/mail-content";
import { subscribeUrl } from "@/lib/paywall-config";
import { adminClient } from "@/lib/supabase/admin";

const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : x?.id ?? null);

/** Don payé : noté une seule fois, puis un merci. L'e-mail du donateur sert à cet envoi et n'est pas gardé. */
export async function recordDonation(tenantId: string, s: Stripe.Checkout.Session): Promise<boolean> {
  const ref = idOf(s.payment_intent);
  if (s.metadata?.klubo_donation !== "1" || s.payment_status !== "paid" || !ref || !s.amount_total) return false;
  const { data, error } = await adminClient().from("donations")
    .upsert({ payment_ref: ref, tenant_id: tenantId, amount_cents: s.amount_total, paid_at: new Date(s.created * 1000).toISOString() } as never, { onConflict: "payment_ref", ignoreDuplicates: true })
    .select("payment_ref");
  if (error) throw new Error(error.message); // Stripe renverra l'événement
  if (data?.length) await thank(tenantId, s);
  return true;
}

// Ne lève jamais d'erreur : un e-mail raté ne doit pas faire rejouer le don.
async function thank(tenantId: string, s: Stripe.Checkout.Session) {
  const to = s.customer_details?.email;
  if (!emailConfigured() || !to || to.endsWith("@example.com")) return;
  try {
    const db = adminClient();
    const [{ data: tenant }, { data: brand }] = await Promise.all([
      db.from("tenants").select("name, slug").eq("id", tenantId).single(),
      db.from("brand_settings").select("primary_color, logo_path").eq("tenant_id", tenantId).maybeSingle(),
    ]);
    const { name, slug } = tenant as unknown as { name: string; slug: string };
    const l = s.metadata?.klubo_locale;
    const locale = isLocale(l) ? l : defaultLocale;
    const page = await subscribeUrl({ tenantId, name, slug }, locale);
    const mail = donatedMail(await mailTexts(locale), { brand: name, page, amount: mailMoney(locale, s.amount_total!, s.currency ?? "eur") });
    await sendEmail({ to, ...renderMail({ name, ...(brand as { primary_color: string; logo_path: string | null } | null) }, mail) });
  } catch (e) {
    console.error("donation email failed", e instanceof Error ? e.message : "unknown");
  }
}

/** Remboursement fait par le média dans Stripe : déduit de ses totaux. Faux si ce paiement n'est pas un don. */
export async function refundDonation(tenantId: string, charge: Stripe.Charge): Promise<boolean> {
  const ref = idOf(charge.payment_intent);
  if (!ref) return false;
  const { data, error } = await adminClient().from("donations").update({ refunded_cents: charge.amount_refunded } as never).eq("payment_ref", ref).eq("tenant_id", tenantId).select("payment_ref");
  if (error) throw new Error(error.message);
  return !!data?.length;
}
