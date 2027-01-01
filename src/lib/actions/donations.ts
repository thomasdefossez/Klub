"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { canEditOffers, getMembership, requireUser } from "@/lib/dal";
import { donationSettings, parseDonation } from "@/lib/donation-rules";
import { parseIssuer, parsePartner, RECEIPT_MODES, SIGNATURE_MAX, signatureUrl, type IssuerField } from "@/lib/receipt-rules";
import { receiptPdf } from "@/lib/receipt-pdf";
import { subscribeUrl } from "@/lib/paywall-config";
import { stripeLive } from "@/lib/server-env";
import { stripe } from "@/lib/stripe";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const slugSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60);
const localeOf = (fd: FormData) => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};

export type DonationState = { ok?: boolean; error?: "purpose" | "amounts" | "failed" } | undefined;
export async function saveDonations(_: DonationState, fd: FormData): Promise<DonationState> {
  const locale = localeOf(fd);
  await requireUser(locale);
  const m = await getMembership();
  if (!m || !canEditOffers(m.role)) return { error: "failed" };
  const values = donationSettings({
    enabled: fd.get("enabled") === "on",
    purpose: String(fd.get("purpose") ?? "").trim().replace(/\s+/g, " "),
    amounts: [0, 1, 2].map((n) => fd.get(`amount_${n}`)),
  });
  if (typeof values === "string") return { error: values };
  const supabase = await createClient();
  const { error } = await supabase.from("donation_settings").upsert({ ...values, tenant_id: m.tenant.id, updated_at: new Date().toISOString() });
  if (error) {
    console.error("donation settings save failed", error.code);
    return { error: "failed" };
  }
  await supabase.rpc("log_action", { tid: m.tenant.id, act: values.enabled ? "donations.on" : "donations.off", tgt: null });
  revalidatePath(`/${locale}/app/offers`);
  revalidatePath(`/${locale}/app/offers/donation`);
  return { ok: true };
}

export type ReceiptState = { ok?: boolean; error?: "partner" | "confirm" | "signature" | "failed" | IssuerField } | undefined;
/** Qui délivre le reçu fiscal. « own » exige l'identité de l'organisme, une signature et la déclaration qu'il en a le droit. */
export async function saveReceipts(_: ReceiptState, fd: FormData): Promise<ReceiptState> {
  const locale = localeOf(fd);
  await requireUser(locale);
  const m = await getMembership();
  if (!m || !canEditOffers(m.role)) return { error: "failed" };
  const text = (k: string) => String(fd.get(k) ?? "").trim().replace(/\s+/g, " ");
  const receipt = RECEIPT_MODES.find((r) => r === fd.get("receipt"));
  if (!receipt) return { error: "failed" };
  const tenant_id = m.tenant.id;
  const supabase = await createClient();
  let partner = {};
  if (receipt === "partner") {
    const p = parsePartner(text("partner_name"), text("partner_url"));
    if (!p) return { error: "partner" };
    partner = p;
  }
  if (receipt === "own") {
    const issuer = parseIssuer(text);
    if (typeof issuer === "string") return { error: issuer };
    const file = fd.get("signature");
    let signature: string | null = null;
    if (file instanceof File && file.size) signature = file.size > SIGNATURE_MAX ? null : signatureUrl(new Uint8Array(await file.arrayBuffer()));
    else {
      const { data } = await supabase.from("receipt_issuers").select("signature").eq("tenant_id", tenant_id).order("confirmed_at", { ascending: false }).limit(1).maybeSingle();
      signature = (data as { signature: string } | null)?.signature ?? null;
    }
    if (!signature) return { error: "signature" };
    if (fd.get("confirm") !== "on") return { error: "confirm" };
    const now = new Date().toISOString();
    try { // une image illisible bloquerait chaque reçu : on dessine un essai avant d'enregistrer
      await receiptPdf({ year: 2000, seq: 1, donor_name: "-", donor_address: "-", amount_cents: 100, paid_at: now, issued_at: now, livemode: false, cancelled_at: null, issuer: { ...issuer, signature } });
    } catch {
      return { error: "signature" };
    }
    const { error } = await supabase.from("receipt_issuers").insert({ ...issuer, signature, tenant_id });
    if (error) {
      console.error("receipt issuer save failed", error.code);
      return { error: "failed" };
    }
  }
  const { error } = await supabase.from("donation_settings").upsert({ tenant_id, receipt, ...partner, updated_at: new Date().toISOString() });
  if (error) {
    console.error("receipt settings save failed", error.code);
    return { error: "failed" };
  }
  await supabase.rpc("log_action", { tid: tenant_id, act: `donations.receipt_${receipt}`, tgt: null });
  revalidatePath(`/${locale}/app/offers`);
  revalidatePath(`/${locale}/app/offers/donation`);
  return { ok: true };
}

export type GiveState = { error: "amount" | "receipt" | "unavailable" | "failed" } | undefined;
/** Un lecteur donne : paiement unique sur le compte Stripe du média. Le montant est le sien, entre les bornes de Klubo. */
export async function startDonation(_: GiveState, fd: FormData): Promise<GiveState> {
  const locale = localeOf(fd);
  const slug = slugSchema.safeParse(fd.get("slug"));
  if (!slug.success) return { error: "unavailable" };
  const other = String(fd.get("other") ?? "").trim();
  const cents = parseDonation(other || fd.get("amount"));
  if (cents === null) return { error: "amount" };
  const db = adminClient();
  let url: string | null = null;
  try {
    const { data: t } = await db.from("tenants").select("id, name, slug, suspended_at").eq("slug", slug.data).maybeSingle();
    const tenant = t as { id: string; name: string; slug: string; suspended_at: string | null } | null;
    if (!tenant || tenant.suspended_at) return { error: "unavailable" };
    const [{ data: acc }, { data: set }, base] = await Promise.all([
      db.from("stripe_accounts").select("account_id, charges_enabled").eq("tenant_id", tenant.id).eq("livemode", stripeLive()).maybeSingle(),
      db.from("donation_settings").select("enabled, receipt").eq("tenant_id", tenant.id).maybeSingle(),
      subscribeUrl({ tenantId: tenant.id, name: tenant.name, slug: tenant.slug }, locale),
    ]);
    const account = acc as { account_id: string; charges_enabled: boolean } | null;
    const settings = set as { enabled: boolean; receipt: string } | null;
    if (!account?.charges_enabled || !settings?.enabled) return { error: "unavailable" };
    const receipt = fd.get("receipt") === "on";
    if (receipt && settings.receipt !== "own") return { error: "receipt" }; // page restée ouverte : ne pas encaisser sur une promesse périmée
    const label = (await getTranslations({ locale, namespace: "pub.give" }))("line", { brand: tenant.name });
    const metadata = { klubo_donation: "1", klubo_locale: locale, ...(receipt && { klubo_receipt: "1" }) };
    const session = await stripe().checkout.sessions.create(
      {
        mode: "payment",
        submit_type: "donate",
        // Carte (et Apple Pay, Google Pay) : la réponse est immédiate, le merci peut partir tout de suite
        allowed_payment_method_types: ["card"],
        // Aucun taux de TVA : rien n'est vendu en échange
        line_items: [{ quantity: 1, price_data: { currency: "eur", unit_amount: cents, product_data: { name: label } } }],
        success_url: `${base}?given=1`,
        cancel_url: `${base}#don`,
        locale,
        // Nom et adresse : demandés seulement à qui veut un reçu
        ...(receipt && { billing_address_collection: "required" as const, name_collection: { individual: { enabled: true } } }),
        metadata,
        payment_intent_data: { description: label, metadata },
      },
      { stripeAccount: account.account_id },
    );
    url = session.url;
  } catch (e) {
    console.error("donation checkout failed", e instanceof Error ? e.message : "unknown");
    return { error: "failed" };
  }
  if (!url) return { error: "failed" };
  redirect(url);
}
