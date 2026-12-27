import "server-only";
import { createHash } from "node:crypto";
import { getTranslations } from "next-intl/server";
import Stripe from "stripe";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { env } from "@/lib/env";
import { serverEnv } from "@/lib/server-env";
import { adminClient } from "@/lib/supabase/admin";
import { introCoupon, PERIOD_MONTHS, type Offer } from "@/lib/offers";
import { taxRateParams, type VatBps } from "@/lib/vat-rules";

let client: Stripe | undefined;

/** Client Stripe de la plateforme. La clé secrète ne quitte jamais le serveur (SEC-01). */
export function stripe(): Stripe {
  client ??= new Stripe(serverEnv("STRIPE_SECRET_KEY"), { appInfo: { name: "Klubo" }, maxNetworkRetries: 2 });
  return client;
}

/**
 * Compte connecté du client : il garde son tableau de bord Stripe complet, paie lui-même les frais Stripe
 * et Stripe couvre les pertes (configuration recommandée par Stripe pour les plateformes SaaS en paiements directs).
 */
export async function createConnectedAccount(p: { email: string; tenantId: string }) {
  return stripe().accounts.create(
    {
      email: p.email,
      country: "FR",
      controller: {
        stripe_dashboard: { type: "full" },
        fees: { payer: "account" },
        losses: { payments: "stripe" },
        requirement_collection: "stripe",
      },
      metadata: { klubo_tenant_id: p.tenantId },
    },
    { idempotencyKey: `acct-create-${p.tenantId}` }, // PAY-05
  );
}

export async function onboardingLink(accountId: string, locale: string) {
  const base = env().NEXT_PUBLIC_SITE_URL;
  return stripe().accountLinks.create({
    account: accountId,
    type: "account_onboarding",
    refresh_url: `${base}/api/stripe/refresh?l=${locale}`,
    return_url: `${base}/${locale}/onboarding?stripe=return`,
  });
}

/** Recopie l'état du compte Stripe (lu chez Stripe, jamais depuis l'URL) et fait avancer l'onboarding. */
export async function syncAccount(account: Stripe.Account) {
  const db = adminClient();
  const { data } = await db
    .from("stripe_accounts")
    .update({
      charges_enabled: account.charges_enabled ?? false,
      details_submitted: account.details_submitted ?? false,
      updated_at: new Date().toISOString(),
    } as never)
    .eq("account_id", account.id)
    .select("tenant_id");
  const tenantId = (data as { tenant_id: string }[] | null)?.[0]?.tenant_id;
  if (tenantId && account.details_submitted) {
    await db.from("tenants").update({ onboarding_step: 4 } as never).eq("id", tenantId).lt("onboarding_step", 4);
  }
  return tenantId ?? null;
}

/**
 * Supprime la fiche client chez Stripe : son abonnement s'arrête tout de suite et sa carte est retirée.
 * Rejouable sans risque. Refuse si cette personne a un autre abonnement en cours, que Klubo ne gère pas.
 */
export async function deleteCustomer(customer: string, subscription: string | null, accountId: string): Promise<"deleted" | "other_subscription"> {
  const opts = { stripeAccount: accountId };
  try {
    const live = await stripe().subscriptions.list({ customer, limit: 100 }, opts); // sans les abonnements terminés
    if (live.data.some((s) => s.id !== subscription)) return "other_subscription";
    await stripe().customers.del(customer, {}, opts);
  } catch (e) {
    if (!(e instanceof Stripe.errors.StripeInvalidRequestError && e.code === "resource_missing")) throw e; // déjà supprimée
  }
  return "deleted";
}

type Priced = Pick<Offer, "id" | "kind" | "price_cents"> & { stripe_price_id: string | null; stripe_price_cents: number | null };

/**
 * Prix Stripe de l'offre, créé sur le compte du client. Un prix Stripe est immuable : si le client a changé son tarif
 * ou le nom de l'offre, la base oublie l'ancien et on en crée un nouveau. Le nom, lu par l'abonné sur sa facture, est dans la langue du média.
 */
export async function ensurePrice(o: Priced, accountId: string) {
  if (o.stripe_price_id && o.stripe_price_cents === o.price_cents) return o.stripe_price_id;
  const db = adminClient();
  const { data, error } = await db.from("offers").select("name, tenants(name, locale)").eq("id", o.id).single();
  if (error) throw new Error(error.message);
  const { name, tenants: tenant } = data as unknown as { name: string | null; tenants: { name: string; locale: string } };
  const t = await getTranslations({ locale: isLocale(tenant.locale) ? tenant.locale : defaultLocale, namespace: "offer" });
  const label = `${tenant.name} · ${name ?? t(o.kind)}`;
  const price = await stripe().prices.create(
    {
      currency: "eur",
      unit_amount: o.price_cents,
      recurring: o.kind === "year" ? { interval: "year" } : { interval: "month", interval_count: PERIOD_MONTHS[o.kind] },
      product_data: { name: label, metadata: { klubo_offer_id: o.id } },
      metadata: { klubo_offer_id: o.id },
    },
    { stripeAccount: accountId, idempotencyKey: `price-${o.id}-${o.price_cents}-${createHash("sha256").update(label).digest("hex").slice(0, 16)}` },
  );
  // Retenu seulement si l'offre n'a pas changé entre-temps
  const save = db.from("offers").update({ stripe_price_id: price.id, stripe_price_cents: o.price_cents } as never).eq("id", o.id).eq("price_cents", o.price_cents);
  await (name === null ? save.is("name", null) : save.eq("name", name));
  return price.id;
}

/** Remise Stripe du prix de bienvenue, créée au premier achat puis réutilisée. `null` si l'offre n'en a pas. */
export async function ensureIntroCoupon(o: Pick<Offer, "id" | "kind" | "price_cents" | "intro_price_cents" | "intro_periods">, accountId: string, locale: string): Promise<string | null> {
  const coupon = introCoupon(o);
  if (!coupon) return null;
  const opts = { stripeAccount: accountId };
  const code = (e: unknown) => (e instanceof Stripe.errors.StripeInvalidRequestError ? e.code : null);
  try {
    await stripe().coupons.retrieve(coupon.id, {}, opts);
  } catch (e) {
    if (code(e) !== "resource_missing") throw e;
    const t = await getTranslations({ locale: isLocale(locale) ? locale : defaultLocale, namespace: "pub" });
    try {
      await stripe().coupons.create({ ...coupon, name: t("welcomeBadge") }, opts);
    } catch (again) {
      if (code(again) !== "resource_already_exists") throw again; // deux premiers acheteurs en même temps
    }
  }
  return coupon.id;
}

/** Taux de TVA du média sur son propre compte Stripe, créé au premier paiement puis réutilisé. */
export async function ensureTaxRate(tenantId: string, accountId: string, bps: VatBps): Promise<string> {
  const db = adminClient();
  const { data, error } = await db.from("stripe_tax_rates").select("tax_rate_id").eq("account_id", accountId).eq("vat_bps", bps).maybeSingle();
  if (error) throw new Error(error.message);
  if (data) return (data as { tax_rate_id: string }).tax_rate_id;
  const rate = await stripe().taxRates.create(taxRateParams(bps), { stripeAccount: accountId, idempotencyKey: `vat-${accountId}-${bps}` });
  // Un échec ici ne bloque pas la vente : le taux sera seulement recréé la fois suivante
  const saved = await db.from("stripe_tax_rates").upsert({ account_id: accountId, vat_bps: bps, tenant_id: tenantId, tax_rate_id: rate.id } as never, { onConflict: "account_id,vat_bps" });
  if (saved.error) console.error("stripe tax rate not saved", saved.error.message);
  return rate.id;
}
