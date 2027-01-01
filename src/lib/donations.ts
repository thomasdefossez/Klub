import "server-only";
import type Stripe from "stripe";
import { defaultLocale, isLocale, type Locale } from "@/i18n/routing";
import { emailConfigured, sendEmail } from "@/lib/email";
import { donatedMail, mailMoney, mailTexts, receiptCancelledMail, renderMail, type MailContent } from "@/lib/mail-content";
import { subscribeUrl } from "@/lib/paywall-config";
import { donorOf } from "@/lib/receipt-rules";
import { loadReceipt } from "@/lib/receipts";
import { adminClient } from "@/lib/supabase/admin";

const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : x?.id ?? null);
const localeOf = (m: Stripe.Metadata | null | undefined): Locale => (isLocale(m?.klubo_locale) ? m.klubo_locale : defaultLocale);
type Synced = { cancelled: string | null; issued: string | null };

/** Don payé : noté une seule fois, avec son reçu si le donateur l'a demandé, puis un merci. L'e-mail du donateur sert à cet envoi et à retrouver sa fiche d'abonné, puis n'est pas gardé. */
export async function recordDonation(tenantId: string, s: Stripe.Checkout.Session): Promise<boolean> {
  const ref = idOf(s.payment_intent);
  if (s.metadata?.klubo_donation !== "1" || s.payment_status !== "paid" || !ref || !s.amount_total) return false;
  const c = s.customer_details;
  const subscriber = await subscriberOf(tenantId, c?.email);
  const { data, error } = await adminClient().from("donations")
    .upsert({ payment_ref: ref, tenant_id: tenantId, subscriber_id: subscriber, amount_cents: s.amount_total, paid_at: new Date(s.created * 1000).toISOString() } as never, { onConflict: "payment_ref", ignoreDuplicates: true })
    .select("payment_ref");
  if (error) throw new Error(error.message); // Stripe renverra l'événement
  const donor = s.metadata.klubo_receipt === "1" ? donorOf(c?.individual_name ?? s.collected_information?.individual_name ?? c?.name, c?.address) : null;
  if (s.metadata.klubo_receipt === "1" && !donor) console.error("receipt: donor name or address missing");
  const receipt = donor && (await syncReceipt(tenantId, ref, s.livemode, donor))?.issued;
  if (data?.length || receipt) {
    const locale = localeOf(s.metadata);
    await mailDonor(tenantId, c?.email, locale, receipt || null, async (o) => donatedMail(await mailTexts(locale), { ...o, amount: mailMoney(locale, s.amount_total!, s.currency ?? "eur") }));
  }
  return true;
}

// Même adresse chez le même média : le don se verra sur cette fiche. Aucune fiche : il reste anonyme.
async function subscriberOf(tenantId: string, email: string | null | undefined): Promise<string | null> {
  if (!email) return null;
  const { data, error } = await adminClient().from("subscribers").select("id").eq("tenant_id", tenantId).eq("email", email.trim().toLowerCase().slice(0, 120)).is("anonymized_at", null).maybeSingle();
  if (error) throw new Error(error.message); // Stripe renverra l'événement, rien n'est encore noté
  return (data as { id: string } | null)?.id ?? null;
}

async function syncReceipt(tenantId: string, ref: string, live: boolean, donor?: { name: string; address: string }): Promise<Synced | null> {
  const { data, error } = await adminClient().rpc("sync_receipt", { p_tenant: tenantId, p_ref: ref, p_live: live, p_name: donor?.name ?? null, p_address: donor?.address ?? null } as never);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Synced[])[0] ?? null;
}

// Ne lève jamais d'erreur : un e-mail raté ne doit pas faire rejouer le don. Le registre montre les reçus qui ne sont pas partis.
async function mailDonor(tenantId: string, to: string | null | undefined, locale: Locale, receiptId: string | null, content: (o: { brand: string; page: string; receipt: string | null }) => Promise<MailContent>) {
  if (!emailConfigured() || !to || to.endsWith("@example.com")) return;
  try {
    const db = adminClient();
    const [{ data: tenant }, { data: brand }, receipt] = await Promise.all([
      db.from("tenants").select("name, slug").eq("id", tenantId).single(),
      db.from("brand_settings").select("primary_color, logo_path").eq("tenant_id", tenantId).maybeSingle(),
      // Reçu impossible à dessiner : le merci part quand même, sans le promettre
      receiptId ? loadReceipt(db, tenantId, receiptId).catch((e) => { console.error("receipt: pdf failed", e instanceof Error ? e.message : "unknown"); return null; }) : null,
    ]);
    const { name, slug } = tenant as unknown as { name: string; slug: string };
    const page = await subscribeUrl({ tenantId, name, slug }, locale);
    const mail = await content({ brand: name, page, receipt: receipt?.number ?? null });
    await sendEmail({
      to,
      ...renderMail({ name, ...(brand as { primary_color: string; logo_path: string | null } | null) }, mail),
      ...(receipt && { attachment: { name: `recu-fiscal-${receipt.number}.pdf`, content: Buffer.from(receipt.pdf).toString("base64") } }),
    });
    if (receipt) await db.from("donation_receipts").update({ sent_at: new Date().toISOString() } as never).eq("id", receiptId!);
  } catch (e) {
    console.error("donation email failed", e instanceof Error ? e.message : "unknown");
  }
}

/** Remboursement fait par le média dans Stripe : déduit de ses totaux, et reçu annulé ou remplacé. Faux si ce paiement n'est pas un don. */
export async function refundDonation(tenantId: string, charge: Stripe.Charge): Promise<boolean> {
  const ref = idOf(charge.payment_intent);
  if (!ref) return false;
  const db = adminClient();
  const { data, error } = await db.from("donations").update({ refunded_cents: charge.amount_refunded } as never).eq("payment_ref", ref).eq("tenant_id", tenantId).select("payment_ref");
  if (error) throw new Error(error.message);
  if (!data?.length) return false;
  const r = await syncReceipt(tenantId, ref, charge.livemode);
  if (r?.cancelled) {
    const { data: old } = await db.from("donation_receipts").select("year, seq").eq("id", r.cancelled).single();
    const locale = localeOf(charge.metadata);
    await mailDonor(tenantId, charge.billing_details?.email ?? charge.receipt_email, locale, r.issued, async (o) => receiptCancelledMail(await mailTexts(locale), { ...o, old: old as unknown as { year: number; seq: number } }));
  }
  return true;
}
