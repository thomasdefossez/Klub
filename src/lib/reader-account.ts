import "server-only";
import { cookies, headers } from "next/headers";
import type Stripe from "stripe";
import { adminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { stripe } from "@/lib/stripe";
import { seal, unseal, type Site } from "@/lib/paywall";
import type { Locale } from "@/i18n/routing";
import { isPeriod, type Period } from "@/lib/offers";
import { applyPause, readPause } from "@/lib/reader-pause";
import { stripeLive } from "@/lib/server-env";
import { paypalLive } from "@/lib/paypal";
import { stancerLive } from "@/lib/stancer";

// Espace abonné : session du lecteur, puis lecture en direct chez Stripe (abonnement, carte, factures).
// Un abonnement payé par PayPal se lit dans la base, tenue à jour par les appels de PayPal (src/lib/paypal-billing.ts).
// Un abonnement payé par Stancer est tenu par Klubo : il se lit aussi dans la base.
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

export type Reader = { id: string; email: string; status: "active" | "paused" | "cancelled"; customerId: string | null; subscriptionId: string | null; kind: string | null; offerId: string | null; /** repris d'un autre outil, et ne paie pas encore par Klubo */ imported: boolean; /** repris : dernier jour payé dans l'ancien outil */ paidUntil: string | null; /** accès offert en cours, avec son dernier jour s'il en a un */ gift: { until: string | null } | null };

export async function currentReader(tenantId: string): Promise<Reader | null> {
  const c = unseal(PURPOSE, (await cookies()).get(cookieName(tenantId))?.value);
  if (!c || c.t !== tenantId) return null;
  const { data } = await adminClient()
    .from("subscribers")
    .select("id, email, status, stripe_customer_id, stripe_subscription_id, offer_id, import_id, current_period_end, free, free_until, offers(kind)")
    .eq("id", c.s)
    .eq("tenant_id", tenantId)
    .is("anonymized_at", null)
    .maybeSingle();
  const r = data as { id: string; email: string; status: Reader["status"]; stripe_customer_id: string | null; stripe_subscription_id: string | null; offer_id: string | null; import_id: string | null; current_period_end: string | null; free: boolean; free_until: string | null; offers: { kind: string } | { kind: string }[] | null } | null;
  if (!r) return null;
  const offer = Array.isArray(r.offers) ? r.offers[0] : r.offers;
  return { id: r.id, email: r.email, status: r.status, customerId: r.stripe_customer_id, subscriptionId: r.stripe_subscription_id, kind: offer?.kind ?? null, offerId: r.offer_id, imported: !!r.import_id, paidUntil: r.import_id ? r.current_period_end : null, gift: r.free && r.status === "active" ? { until: r.free_until } : null };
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
  provider: "stripe" | "paypal" | "stancer";
  customerId: string;
  state: "active" | "ending" | "late" | "paused" | "ended";
  /** Résilier arrête l'accès tout de suite : la période en cours n'est pas payée */
  unpaid: boolean;
  /** PayPal a cessé d'essayer : le lecteur peut régler lui-même */
  settle: boolean;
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
  /** Changement de formule déjà programmé, au prix indiqué. Chez Stripe : seulement vers le mensuel. */
  plannedCents: number | null;
  plannedTo: Period | null;
  /** Passage à l'annuel en attente de paiement */
  awaiting: boolean;
  switchable: boolean;
  /** Un geste peut être proposé à la résiliation : payé, sans prix de bienvenue ni changement en cours */
  stayable: boolean;
  /** Pause demandée par le lecteur, de la fin de la période payée au prochain paiement */
  pause: { from: number; until: number } | null;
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
  const nextOffer = schedule?.metadata?.klubo_next_offer;
  // Une fois la nouvelle formule commencée, Stripe garde la programmation quelque temps : il n'y a plus rien de prévu
  const planned = ours && (nextOffer ? item?.price.metadata?.klubo_offer_id !== nextOffer : interval === "year");
  const next = schedule?.metadata?.klubo_next;
  const simple = s.items.data.length === 1 && (item?.quantity ?? 1) === 1 && (item?.price.recurring?.interval_count ?? 1) === 1;
  return {
    id: s.id,
    provider: "stripe",
    customerId: idOf(s.customer)!,
    state,
    unpaid: s.status === "unpaid",
    settle: false,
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
    plannedTo: planned ? (isPeriod(next) ? next : "month") : null,
    awaiting: !!s.pending_update,
    switchable: state === "active" && s.status === "active" && simple && !s.pending_update && !planned && (!schedule || ours),
    stayable: state === "active" && s.status === "active" && interval !== null && s.items.data.length === 1 && (item?.quantity ?? 1) === 1 && !s.pending_update && !planned && (!schedule || ours) && !s.discounts?.length,
    pause: null,
  };
}

/**
 * Tous les abonnements du lecteur chez ce client. L'email a été prouvé par le code : on retrouve aussi un éventuel
 * doublon (deux achats avec le même email), pour qu'une résiliation ne laisse pas un prélèvement oublié.
 * Seuls les abonnements vendus par Klubo sont montrés : le compte Stripe du client peut servir à d'autres ventes.
 */
export async function loadAccount(site: Site, reader: Reader): Promise<Loaded> {
  const [s, p, x, pause] = await Promise.all([loadStripe(site, reader), loadPayPal(site, reader), loadStancer(site, reader), readPause(reader.id)]);
  // Un abonnement fini n'est montré que s'il n'y en a pas d'autre, ni d'accès offert en cours
  const all = [...x.subs, ...p.subs, ...s.subs].map((sub) => applyPause(sub, pause, Date.now() / 1000));
  const live = all.filter((x) => x.state !== "ended");
  if (live.length > 1) for (const sub of live) sub.stayable = false; // une pause coupe l'accès de la personne : pas avec deux abonnements
  return { account: s.account, subs: live.length || reader.gift ? live : all.slice(0, 1), invoices: [...x.invoices, ...p.invoices, ...s.invoices].sort((a, b) => b.date - a.date) };
}

type Loaded = { account: string | null; subs: ReaderSub[]; invoices: ReaderInvoice[] };
type PayPalRow = {
  id: string; status: "active" | "late" | "unpaid" | "paused" | "ending" | "ended"; period: Period; price_cents: number; offer_id: string | null;
  paid_until: string | null; ended_at: string | null; next_ok: boolean; next_cents: number | null; next_period: Period | null;
};
const seconds = (d: string | null) => (d ? Math.floor(Date.parse(d) / 1000) : null);

async function loadPayPal(site: Site, reader: Reader): Promise<Pick<Loaded, "subs" | "invoices">> {
  const db = adminClient();
  const { data, error } = await db.from("paypal_subscriptions").select("id, status, period, price_cents, offer_id, paid_until, ended_at, next_ok, next_cents, next_period")
    .eq("tenant_id", site.tenantId).eq("subscriber_id", reader.id).eq("live", paypalLive()).order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as PayPalRow[];
  if (!rows.length) return { subs: [], invoices: [] };
  const paid = await db.from("payments").select("id, paid_at, amount_cents, currency").eq("tenant_id", site.tenantId).eq("subscriber_id", reader.id).eq("provider", "paypal").eq("status", "paid").order("paid_at", { ascending: false }).limit(36);
  if (paid.error) throw new Error(paid.error.message);
  return {
    subs: rows.map((r): ReaderSub => ({
      id: r.id, provider: "paypal", customerId: "", state: r.status === "unpaid" ? "late" : r.status,
      unpaid: r.status === "late" || r.status === "unpaid" || r.status === "paused", settle: r.status === "unpaid",
      resumable: false, // PayPal ne sait pas annuler une résiliation
      interval: r.period, offerId: r.offer_id, amountCents: r.price_cents, currency: "eur",
      until: seconds(r.status === "ended" ? r.ended_at : r.paid_until), card: null, itemId: "", scheduleId: null,
      plannedCents: r.next_ok ? r.next_cents : null, plannedTo: r.next_ok ? r.next_period : null, awaiting: false,
      switchable: r.status === "active" && !r.next_ok && !!r.paid_until,
      stayable: r.status === "active" && !r.next_ok && !!r.paid_until, pause: null,
    })),
    invoices: ((paid.data ?? []) as unknown as { id: string; paid_at: string; amount_cents: number; currency: string }[])
      .map((x): ReaderInvoice => ({ id: x.id, date: seconds(x.paid_at)!, amountCents: x.amount_cents, currency: x.currency, paid: true, pdf: null, payUrl: null })),
  };
}

type StancerRow = {
  id: string; customer_id: string | null; status: "active" | "late" | "paused" | "ended"; card_label: string | null; last4: string | null; card_expires: string | null;
  period: Period; price_cents: number; offer_id: string | null; next_cents: number | null; next_period: Period | null; intro_left: number; paid_until: string; cancel_at_end: boolean; ended_at: string | null;
  stancer_charges: { id: string; kind: string; status: string; amount_cents: number; created_at: string; settled_at: string | null }[];
};

async function loadStancer(site: Site, reader: Reader): Promise<Pick<Loaded, "subs" | "invoices">> {
  const { data, error } = await adminClient().from("stancer_subscriptions")
    .select("id, customer_id, status, card_label, last4, card_expires, period, price_cents, offer_id, next_cents, next_period, intro_left, paid_until, cancel_at_end, ended_at, stancer_charges(id, kind, status, amount_cents, created_at, settled_at)")
    .eq("tenant_id", site.tenantId).eq("subscriber_id", reader.id).eq("live", stancerLive()).neq("status", "pending").order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as StancerRow[];
  return {
    subs: rows.map((r): ReaderSub => {
      const due = r.stancer_charges.some((c) => c.kind === "renewal" && (c.status === "open" || c.status === "failed"));
      const state = r.status === "active" && r.cancel_at_end ? "ending" : r.status;
      const [month, year] = (r.card_expires ?? "").split("/").map(Number);
      const planned = state === "active" && !due && r.next_period !== null; // échéance déjà demandée : trop tard pour revenir en arrière
      return {
        id: r.id, provider: "stancer", customerId: r.customer_id ?? "", state,
        unpaid: state === "late" || state === "paused", settle: false, resumable: state === "ending",
        interval: r.period, offerId: r.offer_id, amountCents: r.price_cents, currency: "eur",
        until: state === "ended" ? seconds(r.ended_at) : seconds(`${r.paid_until}T12:00:00Z`),
        card: r.last4 && month && year ? { brand: r.card_label ?? "", last4: r.last4, month, year } : null, itemId: "", scheduleId: null,
        plannedCents: planned ? r.next_cents : null, plannedTo: planned ? r.next_period : null, awaiting: false,
        switchable: state === "active" && !due && r.next_cents === null,
        stayable: state === "active" && !due && r.next_cents === null && r.intro_left === 0, pause: null,
      };
    }),
    invoices: rows.flatMap((r) => r.stancer_charges
      .filter((c) => c.amount_cents > 0 && (c.status === "paid" || (c.status === "failed" && r.status === "late")))
      .map((c): ReaderInvoice => ({ id: c.id, date: seconds(c.settled_at ?? c.created_at)!, amountCents: c.amount_cents, currency: "eur", paid: c.status === "paid", pdf: null, payUrl: null }))),
  };
}

async function loadStripe(site: Site, reader: Reader): Promise<Loaded> {
  if (!reader.customerId) return { account: null, subs: [], invoices: [] };
  const account = await stripeAccountOf(site.tenantId);
  if (!account) return { account, subs: [], invoices: [] };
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
        if (i.total === 0 && i.billing_reason === "subscription_update") continue; // échéance déplacée : Stripe écrit une facture vide
        const paid = i.status === "paid";
        invoices.push({ id: i.id, date: i.created, amountCents: i.total, currency: i.currency, paid, pdf: https(i.invoice_pdf), payUrl: paid ? null : https(i.hosted_invoice_url) });
      }
    }),
  );
  all.sort((a, b) => b.created - a.created);
  const live = all.filter((s) => s.status !== "canceled");
  return { account, subs: (live.length ? live : all.slice(0, 1)).map(toView), invoices: invoices.sort((a, b) => b.date - a.date) };
}
