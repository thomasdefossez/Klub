import "server-only";
import { randomUUID } from "node:crypto";
import { adminClient } from "@/lib/supabase/admin";
import { journeyEvents, recordEvents } from "@/lib/activity";
import { storeAddress } from "@/lib/mailings";
import { stancerFor, stancerLive, StancerError, StancerNotConnected, type Stancer } from "@/lib/stancer";
import { cardExpired, cardOf, customerBody, fullyRefunded, intentOutcome, label, paymentOutcome, payUrl, ref, unfinished, validSignature, VERIFY_CENTS, type StancerIntent, type StancerPayment } from "@/lib/stancer-rules";
import { openReminders } from "@/lib/payment-reminders";
import { sendSubscriberEmail } from "@/lib/subscriber-emails";
import type { Offer } from "@/lib/offers";
import type { Locale } from "@/i18n/routing";
import type { addressSchema } from "@/lib/validation";

// Abonnements payés par carte chez Stancer. Le premier paiement, sur la page de Stancer, enregistre la carte ; Klubo demande ensuite chaque échéance.
// Toutes les décisions (qui payer, combien, jusqu'à quand) sont prises par la base : voir la migration 49.

type Db = ReturnType<typeof adminClient>;
type Sub = { id: string; tenant_id: string; customer_id: string | null; card_id: string | null; locale: Locale; tenants: { name: string } | null };
type Charge = { id: string; tenant_id: string; subscription_id: string; kind: "first" | "renewal" | "card"; amount_cents: number; attempts: number; payment_id: string | null; attempted_at: string };
type Settled =
  | { result: "stale" | "early" | "dropped" }
  | { result: "paid"; kind: "first" | "renewal" | "card"; subscriber: string; subscription: string; locale: string; address: (ReturnType<typeof addressSchema.parse> & { recipient: string }) | null; journey: Record<string, string> | null }
  | { result: "failed"; subscriber: string; subscription: string; locale: string; cents: number; attempts: number; ended: boolean };

const check = <T>({ data, error }: { data: T; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data;
};
const reason = (e: unknown) => (e instanceof Error ? e.message : "unknown");
const SUB = "id, tenant_id, customer_id, card_id, locale, tenants(name)";
const CHARGE = "id, tenant_id, subscription_id, kind, amount_cents, attempts, payment_id, attempted_at";

const isRefused = (e: unknown) => e instanceof StancerError && e.status >= 400 && e.status < 500 && ![401, 403, 409, 429].includes(e.status);
const isIntent = (id: string) => id.startsWith("pi_");
/** Un impayé Stancer dans les relances, à côté des « in_… » de Stripe */
const invoiceOf = (chargeId: string) => `stancer:${chargeId}`;
const iso = (seconds: number | null | undefined) => new Date(seconds ? seconds * 1000 : Date.now()).toISOString();

// ===== Résultat d'un paiement =====

/** Ce que Stancer dit d'un essai. `end` vaut `null` tant que rien n'est tranché. */
type Seen = { end: "paid" | "failed" | null; at: string; details: Record<string, unknown>; payment: StancerPayment | null; intent: StancerIntent | null };

async function seeIntent(m: Stancer, i: StancerIntent, verifyOnly: boolean): Promise<Seen> {
  const end = intentOutcome(i, verifyOnly);
  if (end !== "paid") return { end, at: iso(null), details: {}, payment: null, intent: i };
  const paid = ref(i.payment);
  const payment = paid ? await m.payment(paid) : null;
  const card = ref(payment?.card) ?? ref(i.card);
  const known = card ? await m.card(card) : null;
  // Sans carte gardée, aucune échéance suivante ne passerait : on le voit tout de suite, pas dans un mois
  if (!known) console.error("stancer: no reusable card", i.id);
  return { end, at: iso(payment?.date_paym), details: known ? { first: "true", ...cardOf(known) } : {}, payment, intent: i };
}
const seePayment = (p: StancerPayment): Seen => ({ end: paymentOutcome(p.status), at: iso(p.date_paym), details: {}, payment: p, intent: null });

/** Relit un essai chez Stancer. */
const look = async (m: Stancer, c: Pick<Charge, "amount_cents">, paymentId: string): Promise<Seen> =>
  isIntent(paymentId) ? seeIntent(m, await m.intent(paymentId), c.amount_cents === 0) : seePayment(await m.payment(paymentId));

/** Inscrit ce que Stancer a dit, puis écrit à l'abonné. Rejouable : chaque e-mail ne part qu'une fois. */
async function record(tenantId: string, chargeId: string, paymentId: string, seen: Seen): Promise<Settled["result"] | "waiting"> {
  if (!seen.end) return "waiting";
  const db = adminClient();
  const r = check(await db.rpc("stancer_settle", { p_tenant: tenantId, p_charge: chargeId, p_payment: paymentId, p_paid: seen.end === "paid", p_at: seen.at, p_details: seen.details } as never)) as unknown as Settled;
  // Ancienne page de paiement réglée après coup, alors qu'un autre essai a pris la place : à rembourser à la main
  if (r.result === "stale" && seen.end === "paid") console.error("stancer: paid but no longer expected", paymentId);
  if (r.result === "paid" && r.kind === "first") {
    const ids = { tenantId, subscriberId: r.subscriber };
    // Effacés ensuite de l'abonnement : l'adresse et le parcours ont chacun leur place
    if (r.address) {
      const { recipient, ...address } = r.address;
      await storeAddress(tenantId, r.subscriber, address, recipient).catch((e) => console.error("stancer: address not saved", reason(e)));
    }
    if (r.journey) await recordEvents(tenantId, r.subscriber, journeyEvents(r.journey));
    if (r.address || r.journey) check(await db.from("stancer_subscriptions").update({ address: null, journey: null } as never).eq("id", r.subscription));
    await sendSubscriberEmail({ ...ids, kind: "welcome", ref: r.subscription, locale: r.locale });
  }
  if (r.result === "failed") {
    const ids = { tenantId, subscriberId: r.subscriber };
    if (r.ended) await sendSubscriberEmail({ ...ids, kind: "ended", ref: r.subscription, locale: r.locale });
    else {
      await openReminders(db, { ...ids, invoiceId: invoiceOf(chargeId), amountCents: r.cents, failedAt: Date.parse(seen.at) });
      await sendSubscriberEmail({ ...ids, kind: "payment_failed", ref: invoiceOf(chargeId), locale: r.locale, amountCents: r.cents });
    }
  }
  if (r.result === "paid" && seen.payment?.status === "disputed") await reverse(tenantId, chargeId, paymentId, true);
  return r.result;
}

/** Argent reparti après coup : contesté à la banque (l'abonnement s'arrête) ou remboursé par le média (seul l'historique change). */
async function reverse(tenantId: string, chargeId: string, paymentId: string, disputed: boolean) {
  const stopped = check(await adminClient().rpc("stancer_reverse", { p_tenant: tenantId, p_charge: chargeId, p_payment: paymentId, p_disputed: disputed } as never)) as unknown as { subscriber: string; subscription: string; locale: string } | null;
  if (stopped) await sendSubscriberEmail({ tenantId, subscriberId: stopped.subscriber, kind: "ended", ref: stopped.subscription, locale: stopped.locale });
}

// ===== Page de paiement de Stancer =====

type Checkout = { charge: Pick<Charge, "id" | "amount_cents">; customer: string | null; description: string; locale: Locale; back: string; attempt: string };
/** Page où le lecteur saisit sa carte. Rien à débiter (carte à enregistrer) : une autorisation de 0,50 €, jamais encaissée. */
async function openCheckout(m: Stancer, p: Checkout): Promise<{ id: string; url: string }> {
  const verify = p.charge.amount_cents === 0;
  const intent = await m.createIntent({
    amount: verify ? VERIFY_CENTS : p.charge.amount_cents, currency: "eur", capture: !verify, methods_allowed: ["card"], threeds: "required",
    description: label(p.description), order_id: p.charge.id, return_url: p.back, ...(p.customer && { customer: p.customer }),
  }, p.attempt);
  const url = payUrl(intent.url, p.locale);
  if (!url) throw new Error("checkout url");
  return { id: intent.id, url };
}

export type Buyer = { email: string; first: string; last: string; address: (ReturnType<typeof addressSchema.parse> & { recipient: string }) | null };
/** Premier paiement d'un abonnement. Rien n'est actif tant que Stancer ne l'a pas confirmé. */
export async function startSubscription(p: { tenant: { id: string; name: string }; offer: Offer; buyer: Buyer; journey: Record<string, string>; locale: Locale; base: string }): Promise<string> {
  const db = adminClient();
  const m = await stancerFor(p.tenant.id);
  const { offer, buyer } = p;
  const intro = offer.intro_price_cents !== null && offer.intro_periods ? { cents: offer.intro_price_cents, left: offer.intro_periods - 1 } : null;
  const id = randomUUID(), charge = randomUUID();
  const amount = intro ? intro.cents : offer.price_cents;
  const body = customerBody({ id, name: `${buyer.first} ${buyer.last}`, email: buyer.email });
  const customer = body ? (await m.createCustomer(body)).id : null;
  check(await db.from("stancer_subscriptions").insert({
    id, tenant_id: p.tenant.id, offer_id: offer.id, live: m.live, customer_id: customer, locale: p.locale, period: offer.kind, price_cents: offer.price_cents,
    intro_cents: intro?.cents ?? null, intro_left: intro?.left ?? 0, email: buyer.email, first_name: buyer.first, last_name: buyer.last, address: buyer.address, journey: p.journey,
  } as never));
  check(await db.from("stancer_charges").insert({
    id: charge, tenant_id: p.tenant.id, subscription_id: id, kind: "first", amount_cents: amount, months: { month: 1, quarter: 3, year: 12 }[offer.kind], checkout: true,
  } as never));
  const page = await openCheckout(m, { charge: { id: charge, amount_cents: amount }, customer, description: p.tenant.name, locale: p.locale, back: `${p.base}?paid=${charge}`, attempt: charge });
  check(await db.from("stancer_charges").update({ payment_id: page.id } as never).eq("id", charge));
  return page.url;
}

/** Relit l'essai en cours d'une échéance et l'inscrit. `unfinished` : le lecteur a quitté la page sans payer. */
async function checkCharge(tenantId: string, c: Pick<Charge, "id" | "amount_cents">, paymentId: string): Promise<Settled["result"] | "waiting" | "unfinished"> {
  const seen = await look(await stancerFor(tenantId), c, paymentId);
  if (!seen.end && seen.intent && unfinished(seen.intent)) return "unfinished";
  return record(tenantId, c.id, paymentId, seen);
}

/** Retour du premier paiement. Le numéro d'échéance, impossible à deviner, ne donne accès à rien d'autre qu'à cette réponse. */
export async function firstPaymentResult(tenantId: string, chargeId: string): Promise<"paid" | "waiting" | "failed"> {
  const row = check(await adminClient().from("stancer_charges").select("id, status, payment_id, amount_cents").eq("id", chargeId).eq("tenant_id", tenantId).eq("kind", "first").maybeSingle()) as { id: string; status: string; payment_id: string | null; amount_cents: number } | null;
  if (!row) return "failed"; // paiement abandonné : la demande a été effacée
  if (row.status === "paid") return "paid";
  if (row.status !== "open" || !row.payment_id) return row.status === "open" ? "waiting" : "failed";
  try {
    const r = await checkCharge(tenantId, row, row.payment_id);
    return r === "paid" ? "paid" : r === "dropped" || r === "unfinished" ? "failed" : "waiting";
  } catch (e) {
    console.error("stancer: return not checked", reason(e));
    return "waiting"; // l'appel de Stancer ou le passage quotidien prendra le relais
  }
}

/**
 * Nouvelle carte, choisie par le lecteur. Une échéance refusée est réglée au passage ; sinon la carte est seulement vérifiée, sans débit.
 * Une seule tentative à la fois : jamais en même temps que l'essai automatique de Klubo. `null` : un paiement est déjà en route.
 */
export async function changeMethod(tenantId: string, subscriptionId: string, locale: Locale, account: string): Promise<string | null> {
  const db = adminClient();
  const m = await stancerFor(tenantId);
  const s = check(await db.from("stancer_subscriptions").select(SUB).eq("id", subscriptionId).eq("tenant_id", tenantId).maybeSingle()) as unknown as Sub | null;
  if (!s) throw new Error("no subscription");
  const due = check(await db.from("stancer_charges").select(`${CHARGE}, status, checkout`).eq("subscription_id", s.id).eq("kind", "renewal").in("status", ["open", "failed"]).maybeSingle()) as unknown as (Charge & { status: "open" | "failed"; checkout: boolean }) | null;
  if (due?.status === "open") {
    if (!due.checkout || !due.payment_id) return null;
    // Page de paiement déjà ouverte : on y ramène le lecteur, sans en créer une deuxième
    const seen = await look(m, due, due.payment_id);
    await record(tenantId, due.id, due.payment_id, seen);
    return seen.end ? null : payUrl(seen.intent?.url, locale);
  }
  // La page d'un essai précédent a pu être réglée entre-temps
  if (due?.payment_id && isIntent(due.payment_id) && (await checkCharge(tenantId, due, due.payment_id)) === "paid") return null;
  const charge = due ?? { id: randomUUID(), amount_cents: 0 };
  const attempt = randomUUID();
  if (due) {
    const taken = check(await db.from("stancer_charges").update({ status: "open", checkout: true, payment_id: null, attempted_at: new Date().toISOString() } as never).eq("id", due.id).eq("status", "failed").select("id")) as unknown[];
    if (!taken.length) return null;
  } else {
    check(await db.from("stancer_charges").insert({ id: charge.id, tenant_id: tenantId, subscription_id: s.id, kind: "card", amount_cents: 0, months: 0, checkout: true } as never));
  }
  try {
    const page = await openCheckout(m, { charge, customer: s.customer_id, description: s.tenants?.name ?? "", locale, back: `${account}?method=${charge.id}`, attempt });
    check(await db.from("stancer_charges").update({ payment_id: page.id } as never).eq("id", charge.id));
    return page.url;
  } catch (e) {
    // Refus net : rien n'est en route. Réponse perdue : le passage quotidien vérifiera avant tout nouvel essai.
    if (isRefused(e)) {
      if (due) check(await db.from("stancer_charges").update({ status: "failed", checkout: false } as never).eq("id", due.id).is("payment_id", null));
      else check(await db.from("stancer_charges").delete().eq("id", charge.id));
    }
    throw e;
  }
}

/** Retour du lecteur après avoir changé de moyen de paiement. L'échéance doit être l'une des siennes. */
export async function methodResult(tenantId: string, subscriberId: string, chargeId: string): Promise<"methodSaved" | "cardWaiting" | "error"> {
  const row = check(await adminClient().from("stancer_charges").select("id, status, payment_id, amount_cents, stancer_subscriptions!inner(subscriber_id)").eq("id", chargeId).eq("tenant_id", tenantId).eq("stancer_subscriptions.subscriber_id", subscriberId).maybeSingle()) as unknown as { id: string; status: string; payment_id: string | null; amount_cents: number } | null;
  if (!row) return "error";
  if (row.status === "paid") return "methodSaved";
  if (row.status !== "open" || !row.payment_id) return "error";
  const r = await checkCharge(tenantId, row, row.payment_id);
  return r === "paid" ? "methodSaved" : r === "waiting" ? "cardWaiting" : "error";
}

/** Droit à l'effacement : carte et fiche client supprimées chez Stancer, essais jamais payés compris. Klubo ne demandera plus rien. */
export async function forgetReader(tenantId: string, subscriberId: string, email: string) {
  const db = adminClient();
  const all = () => db.from("stancer_subscriptions").select("card_id, customer_id").eq("tenant_id", tenantId).eq("live", stancerLive());
  const rows = [
    ...(check(await all().eq("subscriber_id", subscriberId)) as unknown as { card_id: string | null; customer_id: string | null }[]),
    ...(check(await all().eq("status", "pending").eq("email", email.toLowerCase())) as unknown as { card_id: string | null; customer_id: string | null }[]),
  ];
  const cards = new Set(rows.flatMap((r) => r.card_id ?? [])), customers = new Set(rows.flatMap((r) => r.customer_id ?? []));
  if (!cards.size && !customers.size) return;
  const m = await stancerFor(tenantId);
  for (const id of cards) await m.remove("cards", id);
  for (const id of customers) await m.remove("customers", id);
}

/** Décision du média ou du lecteur. Klubo tient l'abonnement : la base décide seule et tout de suite. `null` : déjà fini. */
export async function setSubscription(tenantId: string, id: string, wanted: "active" | "paused" | "cancelled") {
  return check(await adminClient().rpc("stancer_set", { p_tenant: tenantId, p_sub: id, p_wanted: wanted } as never)) as "active" | "paused" | "cancelled" | null;
}

// ===== Échéances =====

/** Carte encore utilisable ? Évite de déclarer un abonné « impayé » quand c'est le compte du média qui refuse. */
async function cardUsable(m: Stancer, s: Sub): Promise<boolean> {
  const card = s.card_id ? await m.card(s.card_id) : null;
  return !!card && !cardExpired(card, new Date());
}

/** Échec constaté sans paiement chez Stancer (carte supprimée ou expirée) : on en inscrit un, pour suivre le même chemin qu'un refus. */
async function refuse(c: Charge) {
  const id = `paym_none${randomUUID().replaceAll("-", "")}`;
  const mine = check(await adminClient().from("stancer_charges").update({ payment_id: id } as never).eq("id", c.id).eq("status", "open").is("payment_id", null).select("id")) as unknown[];
  if (mine.length) await record(c.tenant_id, c.id, id, seePayment({ id, status: "failed" }));
}

/** Numéro d'un essai : Stancer refuse deux paiements qui portent le même. 36 caractères au plus. */
const uniqueId = (c: Charge) => `${c.id.replaceAll("-", "")}-${c.attempts}`;

async function attach(db: Db, c: Charge, paymentId: string) {
  check(await db.from("stancer_charges").update({ payment_id: paymentId } as never).eq("id", c.id).eq("status", "open").is("payment_id", null));
}

async function collect(db: Db, m: Stancer, s: Sub, c: Charge): Promise<"asked" | "refused"> {
  let p: StancerPayment | undefined;
  if (!s.card_id) {
    await refuse(c);
    return "refused";
  }
  try {
    p = await m.createPayment({
      amount: c.amount_cents, currency: "eur", capture: true, card: s.card_id, ...(s.customer_id && { customer: s.customer_id }),
      description: label(s.tenants?.name ?? ""), order_id: c.id, unique_id: uniqueId(c),
    }, uniqueId(c));
  } catch (e) {
    // 409 : cet essai existe déjà chez Stancer, sa réponse s'était perdue
    if (e instanceof StancerError && e.status === 409) p = (await m.paymentsOf(uniqueId(c)))[0];
    if (!p) {
      if (!isRefused(e) || (await cardUsable(m, s))) throw e; // panne, ou refus qui ne vient pas de l'abonné : nouvel essai demain
      await refuse(c);
      return "refused";
    }
  }
  await attach(db, c, p.id);
  // Une carte répond le plus souvent tout de suite
  return (await record(c.tenant_id, c.id, p.id, seePayment(p))) === "failed" ? "refused" : "asked";
}

/** Demande partie sans qu'on ait reçu la réponse : on cherche d'abord le paiement chez Stancer, pour ne jamais prélever deux fois. */
async function recover(db: Db, m: Stancer, c: Charge & { checkout: boolean }, s: Sub) {
  if (c.checkout) {
    // Le lecteur n'a jamais reçu l'adresse de cette page : personne ne peut la payer
    if (c.kind === "renewal") check(await db.from("stancer_charges").update({ status: "failed", checkout: false } as never).eq("id", c.id).eq("status", "open").is("payment_id", null));
    else if (c.kind === "card") check(await db.from("stancer_charges").delete().eq("id", c.id).eq("status", "open").is("payment_id", null));
    return;
  }
  const [found] = await m.paymentsOf(uniqueId(c));
  if (!found) return void (await collect(db, m, s, c));
  await attach(db, c, found.id);
  await record(c.tenant_id, c.id, found.id, seePayment(found));
}

/** Page de paiement laissée ouverte : au bout d'un jour, elle ne retient plus l'échéance, et Klubo reprend ses essais. */
async function release(db: Db, c: Charge) {
  if (Date.parse(c.attempted_at) > Date.now() - DAY) return;
  if (c.kind === "renewal") check(await db.from("stancer_charges").update({ status: "failed", checkout: false } as never).eq("id", c.id).eq("status", "open"));
  else if (c.kind === "card") check(await db.from("stancer_charges").delete().eq("id", c.id).eq("status", "open"));
}

// ===== Appels de Stancer =====

type Event = { type?: string; data?: { id?: string; payment?: string | { id: string } | null; payment_intent?: string | { id: string } | null } };
const ID = /^(pi|paym)_[A-Za-z0-9]{1,60}$/;
/** L'échéance dont ces paiements sont le dernier essai */
async function chargeOf(tenantId: string, ids: (string | null | undefined)[]) {
  const safe = ids.filter((x): x is string => !!x && ID.test(x));
  if (!safe.length) return null;
  return check(await adminClient().from("stancer_charges").select(`${CHARGE}, stancer_subscriptions!inner(live)`).eq("tenant_id", tenantId).eq("stancer_subscriptions.live", stancerLive()).in("payment_id", safe).limit(1).maybeSingle()) as unknown as Charge | null;
}

/** « Quelque chose a changé » : on retrouve l'échéance, puis on relit tout chez Stancer. Faux si la signature n'est pas bonne. */
export async function handleStancerEvent(tenantId: string, signature: string | null, raw: string): Promise<boolean> {
  const m = await stancerFor(tenantId);
  if (!m.hook || !validSignature(signature, raw, m.hook)) return false;
  const { type = "", data } = JSON.parse(raw) as Event;
  if (!/^(payment|payment_intent|refund)\./.test(type)) return true;
  const c = await chargeOf(tenantId, [data?.id, ref(data?.payment), ref(data?.payment_intent)]);
  if (!c?.payment_id) return true; // une autre vente du média, ou un essai pas encore rattaché : le retour du lecteur s'en charge
  const seen = await look(m, c, c.payment_id);
  await record(tenantId, c.id, c.payment_id, seen);
  if (type.startsWith("refund.") && seen.payment && fullyRefunded(c.amount_cents, await m.refunds(seen.payment.id))) await reverse(tenantId, c.id, c.payment_id, false);
  return true;
}

/** Traite une liste à plusieurs, en s'arrêtant à l'heure prévue. */
async function each<T>(rows: T[], until: number, work: (row: T) => Promise<void>) {
  const queue = [...rows];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let r = queue.shift(); r && Date.now() < until; r = queue.shift()) await work(r);
  }));
}

const PAGE = 500;
const DAY = 864e5;
/** Passage quotidien. Ce qui n'a pas pu se faire est repris le lendemain. */
export async function runStancer(budgetMs = 240_000) {
  const stats = { asked: 0, refused: 0, checked: 0, ended: 0, errors: 0 };
  const db = adminClient();
  const live = stancerLive();
  const until = Date.now() + budgetMs;
  // Un seul accès par média : s'il est à relier, tous ses abonnés attendent
  const accounts = new Map<string, Promise<Stancer | null>>();
  const account = (tenantId: string) => {
    const known = accounts.get(tenantId);
    if (known) return known;
    const m = stancerFor(tenantId).catch((e) => {
      if (!(e instanceof StancerNotConnected)) console.error("stancer: account unavailable", tenantId, reason(e));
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
      console.error(`stancer: ${what} failed`, reason(e));
    }
  };

  // 1. Paiements dont on n'a pas eu de nouvelles (appel perdu, page de paiement laissée ouverte)
  for (let last = "00000000-0000-0000-0000-000000000000"; Date.now() < until; ) {
    const rows = check(await db.from("stancer_charges").select(`${CHARGE}, checkout, stancer_subscriptions!inner(${SUB}, live)`).eq("status", "open").eq("stancer_subscriptions.live", live)
      .lt("attempted_at", new Date(Date.now() - 15 * 60_000).toISOString()).gt("id", last).order("id").limit(PAGE)) as unknown as (Charge & { checkout: boolean; stancer_subscriptions: Sub })[];
    await each(rows, until, (c) => safely("payment check", async () => {
      const m = await account(c.tenant_id);
      if (!m) return;
      if (c.payment_id) {
        const seen = await look(m, c, c.payment_id);
        await record(c.tenant_id, c.id, c.payment_id, seen);
        if (!seen.end && seen.intent && unfinished(seen.intent)) await release(db, c);
      } else await recover(db, m, c, c.stancer_subscriptions);
      stats.checked++;
    }));
    if (rows.length < PAGE) break;
    last = rows[rows.length - 1]!.id;
  }

  // 2. Résiliés arrivés au bout de leur période
  for (let n = PAGE; n === PAGE && Date.now() < until; ) {
    const over = check(await db.rpc("stancer_finish", { p_live: live } as never)) as unknown as { id: string; tenant_id: string; subscriber_id: string; locale: string }[];
    n = over.length;
    stats.ended += n;
    for (const o of over) await sendSubscriberEmail({ tenantId: o.tenant_id, subscriberId: o.subscriber_id, kind: "ended", ref: o.id, locale: o.locale });
  }

  // 3. Échéances du jour
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  for (let last = "00000000-0000-0000-0000-000000000000"; Date.now() < until; ) {
    const rows = check(await db.from("stancer_subscriptions").select(SUB).in("status", ["active", "late"]).eq("live", live).eq("cancel_at_end", false).lte("next_charge_on", today).gt("id", last).order("id").limit(PAGE)) as unknown as Sub[];
    await each(rows, until, (s) => safely("renewal", async () => {
      const m = await account(s.tenant_id);
      if (!m) return;
      // Échéance refusée, puis une page de paiement ouverte et abandonnée : payée depuis ?
      const left = check(await db.from("stancer_charges").select(CHARGE).eq("subscription_id", s.id).eq("kind", "renewal").eq("status", "failed").like("payment_id", "pi_%").maybeSingle()) as unknown as Charge | null;
      if (left?.payment_id && (await checkCharge(s.tenant_id, left, left.payment_id)) === "paid") return;
      const [c] = check(await db.rpc("stancer_due", { p_sub: s.id } as never)) as unknown as Charge[];
      if (c) stats[await collect(db, m, s, c)]++;
    }));
    if (rows.length < PAGE) break;
    last = rows[rows.length - 1]!.id;
  }

  // 4. Contestations des derniers jours : Stancer n'en prévient pas toujours
  const sellers = check(await db.from("stancer_accounts").select("tenant_id").eq("live", live).eq("broken", false).limit(1000)) as unknown as { tenant_id: string }[];
  await each(sellers, until, ({ tenant_id }) => safely("dispute check", async () => {
    const m = await account(tenant_id);
    if (!m) return;
    for (const d of await m.disputesSince(Math.floor((Date.now() - 4 * DAY) / 1000))) {
      const c = await chargeOf(tenant_id, [ref(d.payment), ref(d.payment_intent)]);
      if (c?.payment_id) await reverse(tenant_id, c.id, c.payment_id, true);
    }
  }));

  // 5. Demandes jamais payées (nom, e-mail, adresse). Gardées 30 jours : la page de Stancer reste ouverte, un paiement tardif doit être reconnu.
  check(await db.from("stancer_subscriptions").delete().eq("status", "pending").lt("created_at", new Date(Date.now() - 30 * DAY).toISOString()));
  return stats;
}
