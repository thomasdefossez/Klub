import "server-only";
import { cookies, headers } from "next/headers";
import type Stripe from "stripe";
import { adminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { stripe } from "@/lib/stripe";
import { seal, unseal, type Site } from "@/lib/paywall";
import type { Locale } from "@/i18n/routing";
import type { Period } from "@/lib/offers";
import { stripeLive } from "@/lib/server-env";

// Espace abonné : session du lecteur, puis lecture en direct chez Stripe (abonnement, carte, factures).
// Session courte, dans un cookie HttpOnly propre à la marque, distincte du jeton de lecture du paywall.

const PURPOSE = "klubo-reader-account-v1";
const SESSION_SECONDS = 3600;
const cookieName = (tenantId: string) => `klubo_reader_${tenantId.slice(0, 8)}`;
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export async function siteBySlug(slug: unknown): Promise<Site | null> {
  if (typeof slug !== "string" || slug.length > 60 || !SLUG.test(slug)) return null;
  const { data } = await adminClient().from("tenants").select("id, name, slug").eq("slug", slug).maybeSingle();
  const t = data as { id: string; name: string; slug: string } | null;
  return t && { tenantId: t.id, name: t.name, slug: t.slug };
}

export async function openReaderSession(tenantId: string, subscriberId: string) {
  (await cookies()).set(cookieName(tenantId), seal(PURPOSE, tenantId, subscriberId, SESSION_SECONDS), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_SECONDS,
  });
}
export async function closeReaderSession(tenantId: string) {
  (await cookies()).delete(cookieName(tenantId));
}

export type Reader = { id: string; email: string; status: "active" | "paused" | "cancelled"; customerId: string | null; subscriptionId: string | null; kind: string | null; /** accès offert en cours, avec son dernier jour s'il en a un */ gift: { until: string | null } | null };

export async function currentReader(tenantId: string): Promise<Reader | null> {
  const c = unseal(PURPOSE, (await cookies()).get(cookieName(tenantId))?.value);
  if (!c || c.t !== tenantId) return null;
  const { data } = await adminClient()
    .from("subscribers")
    .select("id, email, status, stripe_customer_id, stripe_subscription_id, free, free_until, offers(kind)")
    .eq("id", c.s)
    .eq("tenant_id", tenantId)
    .is("anonymized_at", null)
    .maybeSingle();
  const r = data as { id: string; email: string; status: Reader["status"]; stripe_customer_id: string | null; stripe_subscription_id: string | null; free: boolean; free_until: string | null; offers: { kind: string } | { kind: string }[] | null } | null;
  if (!r) return null;
  const offer = Array.isArray(r.offers) ? r.offers[0] : r.offers;
  return { id: r.id, email: r.email, status: r.status, customerId: r.stripe_customer_id, subscriptionId: r.stripe_subscription_id, kind: offer?.kind ?? null, gift: r.free && r.status === "active" ? { until: r.free_until } : null };
}

export async function stripeAccountOf(tenantId: string): Promise<string | null> {
  const { data } = await adminClient().from("stripe_accounts").select("account_id").eq("tenant_id", tenantId).eq("livemode", stripeLive()).maybeSingle();
  return (data as { account_id: string } | null)?.account_id ?? null;
}

/** Adresse de l'espace abonné telle que le lecteur la voit : domaine du client s'il y est, sinon adresse Klubo. */
export async function readerUrls(site: Site, locale: Locale) {
  const host = ((await headers()).get("host") ?? "").toLowerCase().replace(/:\d+$/, "");
  const { data } = await adminClient().from("custom_domains").select("hostname").eq("tenant_id", site.tenantId).eq("verified", true).eq("dns_ok", true).maybeSingle();
  const own = (data as { hostname: string } | null)?.hostname === host;
  const home = own ? `/${locale}` : `/${locale}/s/${site.slug}`;
  const origin = own ? `https://${host}` : env().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  return { home, account: `${home}/account`, absolute: `${origin}${home}/account` };
}

export type ReaderSub = {
  id: string;
  customerId: string;
  state: "active" | "ending" | "late" | "paused" | "ended";
  unpaid: boolean;
  resumable: boolean;
  interval: Period | null;
  /** Offre Klubo du prix en cours */
  offerId: string | null;
  amountCents: number | null;
  currency: string;
  until: number | null;
  card: { brand: string; last4: string; month: number; year: number } | null;
  itemId: string;
  scheduleId: string | null;
  /** Passage au mensuel déjà programmé, au prix indiqué */
  plannedCents: number | null;
  /** Passage à l'annuel en attente de paiement */
  awaiting: boolean;
  switchable: boolean;
};
export type ReaderInvoice = { id: string; date: number; amountCents: number; currency: string; paid: boolean; pdf: string | null; payUrl: string | null };

const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : x?.id ?? null);
const https = (u: string | null | undefined) => (u && u.startsWith("https://") ? u : null);

function toView(s: Stripe.Subscription): ReaderSub {
  const item = s.items.data[0];
  const customer = typeof s.customer === "object" && !("deleted" in s.customer && s.customer.deleted) ? (s.customer as Stripe.Customer) : null;
  const pm = s.default_payment_method ?? customer?.invoice_settings?.default_payment_method ?? null;
  const card = pm && typeof pm === "object" ? pm.card : null;
  const ending = s.cancel_at_period_end || !!s.cancel_at;
  const state: ReaderSub["state"] =
    s.status === "canceled" ? "ended" : ending ? "ending" : s.status === "past_due" || s.status === "unpaid" ? "late" : s.status === "paused" || s.pause_collection ? "paused" : "active";
  const { interval: unit, interval_count: count } = item?.price.recurring ?? {};
  const interval: Period | null = unit === "month" && count === 3 ? "quarter" : unit === "month" && count === 1 ? "month" : unit === "year" && count === 1 ? "year" : null;
  const schedule = s.schedule && typeof s.schedule === "object" && s.schedule.status === "active" ? s.schedule : null;
  const ours = !!schedule?.metadata?.klubo_next; // les programmations faites par le client dans Stripe ne sont pas touchées
  const planned = ours && interval === "year";
  const simple = s.items.data.length === 1 && (item?.quantity ?? 1) === 1 && (item?.price.recurring?.interval_count ?? 1) === 1;
  return {
    id: s.id,
    customerId: idOf(s.customer)!,
    state,
    unpaid: s.status === "unpaid",
    resumable: s.cancel_at_period_end && s.status !== "canceled",
    interval,
    offerId: item?.price.metadata?.klubo_offer_id ?? null,
    amountCents: item?.price.unit_amount ?? null,
    currency: item?.price.currency ?? "eur",
    until: s.status === "canceled" ? s.ended_at : (s.cancel_at ?? item?.current_period_end ?? null),
    card: card ? { brand: card.brand, last4: card.last4, month: card.exp_month, year: card.exp_year } : null,
    itemId: item?.id ?? "",
    scheduleId: schedule?.id ?? null,
    plannedCents: planned ? Number(schedule?.metadata?.klubo_next_cents) || null : null,
    awaiting: !!s.pending_update,
    switchable: state === "active" && s.status === "active" && simple && !s.pending_update && !planned && (!schedule || ours),
  };
}

/**
 * Tous les abonnements du lecteur chez ce client. L'email a été prouvé par le code : on retrouve aussi un éventuel
 * doublon (deux achats avec le même email), pour qu'une résiliation ne laisse pas un prélèvement oublié.
 * Seuls les abonnements vendus par Klubo sont montrés : le compte Stripe du client peut servir à d'autres ventes.
 */
export async function loadAccount(site: Site, reader: Reader): Promise<{ account: string | null; subs: ReaderSub[]; invoices: ReaderInvoice[] }> {
  const account = await stripeAccountOf(site.tenantId);
  if (!account || !reader.customerId) return { account, subs: [], invoices: [] };
  const opt = { stripeAccount: account };
  const found = await stripe().customers.list({ email: reader.email, limit: 10 }, opt);
  const customers = [...new Set([reader.customerId, ...found.data.map((c) => c.id)])];

  const all: Stripe.Subscription[] = [];
  const invoices: ReaderInvoice[] = [];
  await Promise.all(
    customers.map(async (customer) => {
      const [subs, inv] = await Promise.all([
        stripe().subscriptions.list({ customer, status: "all", limit: 20, expand: ["data.schedule", "data.default_payment_method", "data.customer.invoice_settings.default_payment_method"] }, opt),
        stripe().invoices.list({ customer, limit: 36 }, opt),
      ]);
      const mine = subs.data.filter((s) => (s.metadata?.klubo_tenant_id === site.tenantId || s.id === reader.subscriptionId) && s.status !== "incomplete" && s.status !== "incomplete_expired");
      all.push(...mine);
      const ids = new Set(mine.map((s) => s.id));
      for (const i of inv.data) {
        const sub = idOf(i.parent?.subscription_details?.subscription);
        if (!i.id || !sub || !ids.has(sub) || (i.status !== "paid" && i.status !== "open")) continue;
        const paid = i.status === "paid";
        invoices.push({ id: i.id, date: i.created, amountCents: i.total, currency: i.currency, paid, pdf: https(i.invoice_pdf), payUrl: paid ? null : https(i.hosted_invoice_url) });
      }
    }),
  );
  all.sort((a, b) => b.created - a.created);
  const live = all.filter((s) => s.status !== "canceled");
  return { account, subs: (live.length || reader.gift ? live : all.slice(0, 1)).map(toView), invoices: invoices.sort((a, b) => b.date - a.date) };
}
