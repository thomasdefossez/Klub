import "server-only";
import { randomUUID } from "node:crypto";
import { adminClient } from "@/lib/supabase/admin";
import { journeyEvents, recordEvents } from "@/lib/activity";
import { storeAddress } from "@/lib/mailings";
import { mollieConfigured, mollieFor, mollieLive, mollieWebhookUrl, MollieError, MollieNotConnected, refreshMollie, type Mollie } from "@/lib/mollie";
import { checkoutUrl, eur, methodOf, mollieLocale, outcome, reversal, type MolliePayment } from "@/lib/mollie-rules";
import { openReminders } from "@/lib/payment-reminders";
import { sendSubscriberEmail } from "@/lib/subscriber-emails";
import type { Offer } from "@/lib/offers";
import type { Locale } from "@/i18n/routing";
import type { addressSchema } from "@/lib/validation";

// Abonnements payés par Mollie. Le premier paiement, sur la page de Mollie, donne un mandat ; Klubo demande ensuite chaque échéance.
// Toutes les décisions (qui payer, combien, jusqu'à quand) sont prises par la base : voir la migration 47.

type Db = ReturnType<typeof adminClient>;
type Sub = { id: string; tenant_id: string; customer_id: string | null; mandate_id: string | null; locale: Locale; tenants: { name: string } | null };
type Charge = { id: string; tenant_id: string; subscription_id: string; amount_cents: number; attempts: number; payment_id: string | null; attempted_at: string };
type Settled =
  | { result: "stale" | "early" | "dropped" }
  | { result: "paid"; kind: "first" | "renewal" | "card"; subscriber: string; subscription: string; locale: string; address: (ReturnType<typeof addressSchema.parse> & { recipient: string }) | null; journey: Record<string, string> | null }
  | { result: "failed"; subscriber: string; subscription: string; locale: string; cents: number; attempts: number; ended: boolean };

const check = <T>({ data, error }: { data: T; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data;
};
const reason = (e: unknown) => (e instanceof Error ? e.message : "unknown");
const SUB = "id, tenant_id, customer_id, mandate_id, locale, tenants(name)";
const CHARGE = "id, tenant_id, subscription_id, amount_cents, attempts, payment_id, attempted_at";

const isRefused = (e: unknown) => e instanceof MollieError && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 403 && e.status !== 429;

// ===== Résultat d'un paiement =====

/** Inscrit le résultat d'un paiement relu chez Mollie, puis écrit à l'abonné. Rejouable : chaque e-mail ne part qu'une fois. */
export async function applyPayment(tenantId: string, chargeId: string, p: MolliePayment): Promise<Settled["result"] | "waiting"> {
  const db = adminClient();
  const end = outcome(p);
  if (!end) return "waiting";
  const at = (end === "paid" ? p.paidAt : p.failedAt) ?? new Date().toISOString();
  const r = check(await db.rpc("mollie_settle", { p_tenant: tenantId, p_charge: chargeId, p_payment: p.id, p_paid: end === "paid", p_at: at, p_details: methodOf(p) } as never)) as unknown as Settled;
  if (r.result === "paid" && r.kind === "first") {
    const ids = { tenantId, subscriberId: r.subscriber };
    // Effacés ensuite de l'abonnement : l'adresse et le parcours ont chacun leur place
    if (r.address) {
      const { recipient, ...address } = r.address;
      await storeAddress(tenantId, r.subscriber, address, recipient).catch((e) => console.error("mollie: address not saved", reason(e)));
    }
    if (r.journey) await recordEvents(tenantId, r.subscriber, journeyEvents(r.journey));
    if (r.address || r.journey) check(await db.from("mollie_subscriptions").update({ address: null, journey: null } as never).eq("id", r.subscription));
    await sendSubscriberEmail({ ...ids, kind: "welcome", ref: r.subscription, locale: r.locale });
  }
  if (r.result === "failed") {
    const ids = { tenantId, subscriberId: r.subscriber };
    if (r.ended) await sendSubscriberEmail({ ...ids, kind: "ended", ref: r.subscription, locale: r.locale });
    else {
      await openReminders(db, { ...ids, invoiceId: chargeId, amountCents: r.cents, failedAt: Date.parse(at) });
      await sendSubscriberEmail({ ...ids, kind: "payment_failed", ref: chargeId, locale: r.locale, amountCents: r.cents });
    }
  }
  const back = reversal(p);
  if (back && r.result === "paid") {
    const stopped = check(await db.rpc("mollie_reverse", { p_tenant: tenantId, p_charge: chargeId, p_payment: p.id, p_disputed: back === "disputed" } as never)) as unknown as { subscriber: string; subscription: string; locale: string } | null;
    if (stopped) await sendSubscriberEmail({ tenantId, subscriberId: stopped.subscriber, kind: "ended", ref: stopped.subscription, locale: stopped.locale });
  }
  return r.result;
}

/** Relit un paiement et l'inscrit. */
export async function checkPayment(tenantId: string, chargeId: string, paymentId: string) {
  const m = await mollieFor(tenantId);
  return applyPayment(tenantId, chargeId, await m.payment(paymentId));
}

// ===== Page de paiement de Mollie =====

type Checkout = { charge: Pick<Charge, "id" | "tenant_id" | "amount_cents">; customer: string; description: string; locale: Locale; back: string; attempt: string };
/** Paiement fait par le lecteur chez Mollie ; il donne le mandat des échéances suivantes. */
async function openCheckout(m: Mollie, p: Checkout): Promise<{ id: string; url: string }> {
  const payment = await m.createPayment({
    amount: eur(p.charge.amount_cents), description: p.description, redirectUrl: p.back, webhookUrl: mollieWebhookUrl(p.charge.tenant_id, p.charge.id),
    customerId: p.customer, sequenceType: "first", locale: mollieLocale[p.locale], metadata: { klubo_charge: p.charge.id },
    ...(p.charge.amount_cents === 0 && { method: "creditcard" }), // seule la carte s'enregistre sans rien débiter
  }, `${p.charge.id}-${p.attempt}`);
  const url = checkoutUrl(payment);
  if (!url) throw new Error("checkout url");
  return { id: payment.id, url };
}

export type Buyer = { email: string; first: string; last: string; address: (ReturnType<typeof addressSchema.parse> & { recipient: string }) | null };
/** Premier paiement d'un abonnement. Rien n'est actif tant que Mollie ne l'a pas confirmé. */
export async function startSubscription(p: { tenant: { id: string; name: string }; offer: Offer; buyer: Buyer; journey: Record<string, string>; locale: Locale; base: string }): Promise<string> {
  const db = adminClient();
  const m = await mollieFor(p.tenant.id);
  const { offer, buyer } = p;
  const intro = offer.intro_price_cents !== null && offer.intro_periods ? { cents: offer.intro_price_cents, left: offer.intro_periods - 1 } : null;
  const id = randomUUID(), charge = randomUUID();
  const amount = intro ? intro.cents : offer.price_cents;
  const customer = await m.createCustomer({ name: `${buyer.first} ${buyer.last}`, email: buyer.email, locale: mollieLocale[p.locale] });
  check(await db.from("mollie_subscriptions").insert({
    id, tenant_id: p.tenant.id, offer_id: offer.id, live: m.live, customer_id: customer.id, locale: p.locale, period: offer.kind, price_cents: offer.price_cents,
    intro_cents: intro?.cents ?? null, intro_left: intro?.left ?? 0, email: buyer.email, first_name: buyer.first, last_name: buyer.last, address: buyer.address, journey: p.journey,
  } as never));
  check(await db.from("mollie_charges").insert({
    id: charge, tenant_id: p.tenant.id, subscription_id: id, kind: "first", amount_cents: amount, months: { month: 1, quarter: 3, year: 12 }[offer.kind], checkout: true,
  } as never));
  const page = await openCheckout(m, { charge: { id: charge, tenant_id: p.tenant.id, amount_cents: amount }, customer: customer.id, description: p.tenant.name, locale: p.locale, back: `${p.base}?paid=${charge}`, attempt: "1" });
  check(await db.from("mollie_charges").update({ payment_id: page.id } as never).eq("id", charge));
  return page.url;
}

/** Retour du premier paiement. Le numéro d'échéance, impossible à deviner, ne donne accès à rien d'autre qu'à cette réponse. */
export async function firstPaymentResult(tenantId: string, chargeId: string): Promise<"paid" | "waiting" | "failed"> {
  const row = check(await adminClient().from("mollie_charges").select("status, payment_id").eq("id", chargeId).eq("tenant_id", tenantId).eq("kind", "first").maybeSingle()) as { status: string; payment_id: string | null } | null;
  if (!row) return "failed"; // paiement abandonné : la demande a été effacée
  if (row.status === "paid") return "paid";
  if (row.status !== "open" || !row.payment_id) return row.status === "open" ? "waiting" : "failed";
  try {
    const r = await checkPayment(tenantId, chargeId, row.payment_id);
    return r === "paid" ? "paid" : r === "dropped" ? "failed" : "waiting";
  } catch (e) {
    console.error("mollie: return not checked", reason(e));
    return "waiting"; // le webhook prendra le relais
  }
}

/**
 * Nouveau moyen de paiement, choisi par le lecteur. Une échéance refusée est réglée au passage ; sinon la carte est enregistrée pour 0 €.
 * Une seule tentative à la fois : jamais en même temps que l'essai automatique de Klubo. `null` : un paiement est déjà en route.
 */
export async function changeMethod(tenantId: string, subscriptionId: string, locale: Locale, account: string): Promise<string | null> {
  const db = adminClient();
  const m = await mollieFor(tenantId);
  const s = check(await db.from("mollie_subscriptions").select(SUB).eq("id", subscriptionId).eq("tenant_id", tenantId).maybeSingle()) as unknown as Sub | null;
  if (!s?.customer_id) throw new Error("no customer");
  const due = check(await db.from("mollie_charges").select(`${CHARGE}, status, checkout`).eq("subscription_id", s.id).eq("kind", "renewal").in("status", ["open", "failed"]).maybeSingle()) as unknown as (Charge & { status: "open" | "failed"; checkout: boolean }) | null;
  if (due?.status === "open") {
    if (!due.checkout || !due.payment_id) return null;
    // Page de paiement déjà ouverte : on y ramène le lecteur, sans en créer une deuxième
    const p = await m.payment(due.payment_id);
    await applyPayment(tenantId, due.id, p);
    return outcome(p) ? null : checkoutUrl(p);
  }
  const charge = due ?? { id: randomUUID(), tenant_id: tenantId, amount_cents: 0 };
  const attempt = randomUUID();
  if (due) {
    const taken = check(await db.from("mollie_charges").update({ status: "open", checkout: true, payment_id: null, attempted_at: new Date().toISOString() } as never).eq("id", due.id).eq("status", "failed").select("id")) as unknown[];
    if (!taken.length) return null;
  } else {
    check(await db.from("mollie_charges").insert({ id: charge.id, tenant_id: tenantId, subscription_id: s.id, kind: "card", amount_cents: 0, months: 0, checkout: true } as never));
  }
  try {
    const page = await openCheckout(m, { charge, customer: s.customer_id, description: s.tenants?.name ?? "", locale, back: `${account}?method=${charge.id}`, attempt });
    check(await db.from("mollie_charges").update({ payment_id: page.id } as never).eq("id", charge.id));
    return page.url;
  } catch (e) {
    // Refus net : rien n'est en route. Réponse perdue : le passage quotidien vérifiera avant tout nouvel essai.
    if (e instanceof MollieError && e.status < 500) {
      if (due) check(await db.from("mollie_charges").update({ status: "failed", checkout: false } as never).eq("id", due.id).is("payment_id", null));
      else check(await db.from("mollie_charges").delete().eq("id", charge.id));
    }
    throw e;
  }
}

/** Retour du lecteur après avoir changé de moyen de paiement. L'échéance doit être l'une des siennes. */
export async function methodResult(tenantId: string, subscriberId: string, chargeId: string): Promise<"methodSaved" | "cardWaiting" | "error"> {
  const row = check(await adminClient().from("mollie_charges").select("status, payment_id, mollie_subscriptions!inner(subscriber_id)").eq("id", chargeId).eq("tenant_id", tenantId).eq("mollie_subscriptions.subscriber_id", subscriberId).maybeSingle()) as unknown as { status: string; payment_id: string | null } | null;
  if (!row) return "error";
  if (row.status === "paid") return "methodSaved";
  if (row.status !== "open" || !row.payment_id) return "error";
  const r = await checkPayment(tenantId, chargeId, row.payment_id);
  return r === "paid" ? "methodSaved" : r === "waiting" ? "cardWaiting" : "error";
}

// ===== Échéances =====

/** Mandat encore utilisable ? Évite de déclarer un abonné « impayé » quand c'est le compte du média qui refuse. */
async function mandateUsable(m: Mollie, s: Sub): Promise<boolean> {
  try {
    const r = await m.get<{ _embedded: { mandates: { id: string; status: string }[] } }>(`/customers/${encodeURIComponent(s.customer_id!)}/mandates`, { limit: "50" });
    return r._embedded.mandates.some((x) => x.status !== "invalid" && (!s.mandate_id || x.id === s.mandate_id));
  } catch (e) {
    if (e instanceof MollieError && (e.status === 404 || e.status === 410)) return false; // client supprimé chez Mollie
    throw e;
  }
}

/** Échec constaté sans paiement chez Mollie (mandat annulé) : on en inscrit un, pour suivre le même chemin qu'un refus. */
async function refuse(c: Charge) {
  const db = adminClient();
  const id = `tr_none${randomUUID().replaceAll("-", "")}`;
  const mine = check(await db.from("mollie_charges").update({ payment_id: id } as never).eq("id", c.id).eq("status", "open").is("payment_id", null).select("id")) as unknown[];
  if (mine.length) await applyPayment(c.tenant_id, c.id, { id, status: "failed", amount: eur(c.amount_cents) });
}

async function collect(db: Db, m: Mollie, s: Sub, c: Charge): Promise<"asked" | "refused"> {
  let p: MolliePayment;
  try {
    p = await m.createPayment({
      amount: eur(c.amount_cents), description: s.tenants?.name ?? "", webhookUrl: mollieWebhookUrl(c.tenant_id, c.id), customerId: s.customer_id,
      ...(s.mandate_id && { mandateId: s.mandate_id }), sequenceType: "recurring", metadata: { klubo_charge: c.id, klubo_attempt: c.attempts },
    }, `${c.id}-${c.attempts}`);
  } catch (e) {
    if (!isRefused(e) || (await mandateUsable(m, s))) throw e; // panne, ou refus qui ne vient pas de l'abonné : nouvel essai demain
    await refuse(c);
    return "refused";
  }
  check(await db.from("mollie_charges").update({ payment_id: p.id } as never).eq("id", c.id).eq("status", "open").is("payment_id", null));
  await applyPayment(c.tenant_id, c.id, p); // une carte répond parfois tout de suite
  return "asked";
}

/** Demande partie sans qu'on ait reçu la réponse : on cherche d'abord le paiement chez Mollie, pour ne jamais prélever deux fois. */
async function recover(db: Db, m: Mollie, c: Charge & { kind: string; checkout: boolean }, s: Sub) {
  const list = await m.get<{ _embedded: { payments: MolliePayment[] } }>(`/customers/${encodeURIComponent(s.customer_id!)}/payments`, { limit: "50" });
  const since = Date.parse(c.attempted_at) - 60_000;
  const found = list._embedded.payments.find((p) => p.metadata?.klubo_charge === c.id && Date.parse(p.createdAt ?? "") >= since);
  if (found) {
    check(await db.from("mollie_charges").update({ payment_id: found.id } as never).eq("id", c.id).eq("status", "open").is("payment_id", null));
    await applyPayment(c.tenant_id, c.id, found);
  } else if (c.kind === "renewal" && !c.checkout) await collect(db, m, s, c);
  else if (c.kind === "renewal") check(await db.from("mollie_charges").update({ status: "failed", checkout: false } as never).eq("id", c.id).eq("status", "open").is("payment_id", null));
  else if (c.kind === "card") check(await db.from("mollie_charges").delete().eq("id", c.id).eq("status", "open").is("payment_id", null));
}

/** Traite une liste à plusieurs, en s'arrêtant à l'heure prévue. */
async function each<T>(rows: T[], until: number, work: (row: T) => Promise<void>) {
  const queue = [...rows];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let r = queue.shift(); r && Date.now() < until; r = queue.shift()) await work(r);
  }));
}

const PAGE = 500;
/** Passage quotidien. Ce qui n'a pas pu se faire est repris le lendemain. */
export async function runMollie(budgetMs = 240_000) {
  const stats = { asked: 0, refused: 0, checked: 0, ended: 0, errors: 0 };
  if (!mollieConfigured()) return stats;
  const db = adminClient();
  const live = mollieLive();
  const until = Date.now() + budgetMs;
  // Un seul accès par média : s'il est à relier, tous ses abonnés attendent
  const accounts = new Map<string, Promise<Mollie | null>>();
  const account = (tenantId: string) => {
    const known = accounts.get(tenantId);
    if (known) return known;
    const m = mollieFor(tenantId).catch((e) => {
      if (!(e instanceof MollieNotConnected)) console.error("mollie: account unavailable", tenantId, reason(e));
      return null;
    });
    accounts.set(tenantId, m);
    return m;
  };
  const safely = async (what: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (e) {
      stats.errors++; // un abonné en erreur ne bloque pas les autres
      console.error(`mollie: ${what} failed`, reason(e));
    }
  };

  // 1. Paiements dont on n'a pas eu de nouvelles (webhook perdu, prélèvement SEPA en cours)
  for (let last = "00000000-0000-0000-0000-000000000000"; Date.now() < until; ) {
    const rows = check(await db.from("mollie_charges").select(`${CHARGE}, kind, checkout, mollie_subscriptions!inner(${SUB}, live)`).eq("status", "open").eq("mollie_subscriptions.live", live)
      .lt("attempted_at", new Date(Date.now() - 15 * 60_000).toISOString()).gt("id", last).order("id").limit(PAGE)) as unknown as (Charge & { kind: string; checkout: boolean; mollie_subscriptions: Sub })[];
    await each(rows, until, (c) => safely("payment check", async () => {
      const m = await account(c.tenant_id);
      if (!m) return;
      if (c.payment_id) await applyPayment(c.tenant_id, c.id, await m.payment(c.payment_id));
      else await recover(db, m, c, c.mollie_subscriptions);
      stats.checked++;
    }));
    if (rows.length < PAGE) break;
    last = rows[rows.length - 1]!.id;
  }

  // 2. Résiliés arrivés au bout de leur période
  for (let n = PAGE; n === PAGE && Date.now() < until; ) {
    const over = check(await db.rpc("mollie_finish", { p_live: live } as never)) as unknown as { id: string; tenant_id: string; subscriber_id: string; locale: string }[];
    n = over.length;
    stats.ended += n;
    for (const o of over) await sendSubscriberEmail({ tenantId: o.tenant_id, subscriberId: o.subscriber_id, kind: "ended", ref: o.id, locale: o.locale });
  }

  // 3. Échéances du jour
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  for (let last = "00000000-0000-0000-0000-000000000000"; Date.now() < until; ) {
    const rows = check(await db.from("mollie_subscriptions").select(SUB).in("status", ["active", "late"]).eq("live", live).eq("cancel_at_end", false).lte("next_charge_on", today).gt("id", last).order("id").limit(PAGE)) as unknown as Sub[];
    await each(rows, until, (s) => safely("renewal", async () => {
      const m = await account(s.tenant_id);
      if (!m || !s.customer_id) return;
      const [c] = check(await db.rpc("mollie_due", { p_sub: s.id } as never)) as unknown as Charge[];
      if (c) stats[await collect(db, m, s, c)]++;
    }));
    if (rows.length < PAGE) break;
    last = rows[rows.length - 1]!.id;
  }

  // 4. Entreprises que Mollie vérifiait encore, et demandes jamais payées (nom, e-mail, adresse) de plus de 7 jours
  const waiting = check(await db.from("mollie_accounts").select("tenant_id").eq("live", true).eq("can_receive", false).eq("broken", false).limit(PAGE)) as unknown as { tenant_id: string }[];
  if (live) for (const a of waiting) await refreshMollie(a.tenant_id);
  check(await db.from("mollie_subscriptions").delete().eq("status", "pending").lt("created_at", new Date(Date.now() - 7 * 864e5).toISOString()));
  return stats;
}
