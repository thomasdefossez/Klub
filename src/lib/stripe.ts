import "server-only";
import Stripe from "stripe";
import { env } from "@/lib/env";
import { serverEnv } from "@/lib/server-env";
import { adminClient } from "@/lib/supabase/admin";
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

const INTERVAL = { month: "month", year: "year" } as const;
export type SellableKind = keyof typeof INTERVAL;

/**
 * Prix Stripe de la formule, créé sur le compte du client. Un prix Stripe est immuable :
 * si le client a changé son tarif, on en crée un nouveau (clé d'idempotence liée au montant).
 */
export async function ensurePrice(o: { id: string; kind: SellableKind; price_cents: number; stripe_price_id: string | null; stripe_price_cents: number | null }, accountId: string, brand: string) {
  if (o.stripe_price_id && o.stripe_price_cents === o.price_cents) return o.stripe_price_id;
  const price = await stripe().prices.create(
    {
      currency: "eur",
      unit_amount: o.price_cents,
      recurring: { interval: INTERVAL[o.kind] },
      product_data: { name: `${brand} · ${o.kind === "month" ? "Monthly" : "Yearly"}`, metadata: { klubo_offer_id: o.id } },
      metadata: { klubo_offer_id: o.id },
    },
    { stripeAccount: accountId, idempotencyKey: `price-${o.id}-${o.price_cents}` },
  );
  await adminClient().from("offers").update({ stripe_price_id: price.id, stripe_price_cents: o.price_cents } as never).eq("id", o.id);
  return price.id;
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
