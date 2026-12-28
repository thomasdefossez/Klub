import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getTranslations } from "next-intl/server";
import { isLocale, defaultLocale, type Locale } from "@/i18n/routing";
import { journeyEvents, recordEvents } from "@/lib/activity";
import { saveShipping } from "@/lib/mailings";
import type { Offer, Period } from "@/lib/offers";
import { markRecovered, openReminders, stopReminders } from "@/lib/payment-reminders";
import { paypalFor, paypalLive, PayPalError, PayPalNotConnected, type PayPal } from "@/lib/paypal";
import { approveUrl, centsOf, paymentStatus, paypalLocale, planBody, stateOf, type PayPalSubscription } from "@/lib/paypal-rules";
import { normEmail } from "@/lib/paywall";
import { sendSubscriberEmail } from "@/lib/subscriber-emails";
import { adminClient } from "@/lib/supabase/admin";

// Abonnements payés par PayPal. PayPal prélève, réessaie et suspend ; Klubo relit l'état et en tire l'accès, les e-mails et les relances.
// Toutes les transitions sont décidées par la base : voir paypal_apply (migration 48).

type Row = { id: string; tenant_id: string; paypal_id: string | null; status: string; held: boolean; plan_id: string; offer_id: string | null; subscriber_id: string | null; late_since: string | null };
type Applied =
  | { result: "none" | "waiting" | "dropped" }
  | { result: "applied"; was: string; now: string; subscriber: string; locale: string; cents: number; journey: Record<string, string> | null; late: string };

const ROW = "id, tenant_id, paypal_id, status, held, plan_id, offer_id, subscriber_id, late_since";
const DAY = 864e5;
const check = <T>({ data, error }: { data: T; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data;
};
const reason = (e: unknown) => (e instanceof Error ? e.message : "unknown");
const row = async (tenantId: string, id: string) =>
  check(await adminClient().from("paypal_subscriptions").select(ROW).eq("id", id).eq("tenant_id", tenantId).eq("live", paypalLive()).maybeSingle()) as unknown as Row | null;

// ===== Relire et inscrire =====

/** Mouvements d'argent des derniers mois, dans l'historique de l'abonné. Rejouable. */
async function savePayments(p: PayPal, r: Row, subscriberId: string) {
  const list = await p.transactions(r.paypal_id!, new Date(Date.now() - 100 * DAY));
  const rows = list.flatMap((t) => {
    const status = paymentStatus(t.status);
    return status && centsOf(t.amount_with_breakdown?.gross_amount) > 0 ? [{
      tenant_id: r.tenant_id, subscriber_id: subscriberId, amount_cents: centsOf(t.amount_with_breakdown?.gross_amount),
      currency: t.amount_with_breakdown?.gross_amount?.currency_code ?? "EUR", status, provider: "paypal", provider_ref: t.id, paid_at: t.time,
    }] : [];
  });
  if (rows.length) check(await adminClient().from("payments").upsert(rows as never, { onConflict: "provider,provider_ref" }));
}

/** Relit un abonnement chez PayPal, inscrit son état, puis écrit à l'abonné. Rejouable : chaque e-mail ne part qu'une fois. */
export async function refresh(p: PayPal, r: Row): Promise<Applied["result"]> {
  if (!r.paypal_id) return "waiting";
  const db = adminClient();
  const s = await p.subscription(r.paypal_id);
  if (s.custom_id !== r.id) throw new Error("custom_id"); // jamais l'abonnement d'un autre
  const applied = await apply(r, stateOf(s, r.held), s);
  if (applied.result !== "applied") return applied.result;
  const ids = { tenantId: r.tenant_id, subscriberId: applied.subscriber };
  await savePayments(p, r, applied.subscriber);

  if (applied.was === "pending") {
    const a = s.subscriber?.shipping_address;
    if (a && (await isPaper(r.offer_id))) {
      await saveShipping(r.tenant_id, applied.subscriber, {
        name: a.name?.full_name ?? "",
        address: { line1: a.address?.address_line_1 ?? null, line2: a.address?.address_line_2 ?? null, postal_code: a.address?.postal_code ?? null, city: a.address?.admin_area_2 ?? null, country: a.address?.country_code ?? null },
      } as Parameters<typeof saveShipping>[2]);
    }
    if (applied.journey) await recordEvents(r.tenant_id, applied.subscriber, journeyEvents(applied.journey));
    await sendSubscriberEmail({ ...ids, kind: "welcome", ref: r.id, locale: applied.locale });
  }
  const owed = applied.now === "late" || applied.now === "unpaid";
  if (owed) {
    const amountCents = centsOf(s.billing_info?.outstanding_balance) || centsOf(s.billing_info?.last_failed_payment?.amount) || applied.cents;
    // Rejoués à chaque lecture : un passage interrompu ne perd ni la relance ni l'e-mail
    await openReminders(db, { ...ids, invoiceId: applied.late, amountCents, failedAt: Date.now() });
    const mail = applied.now === "late" ? { kind: "payment_failed", ref: applied.late, paypal: "late" } as const : { kind: "payment_reminder", ref: `${applied.late}:cut`, paypal: "cut" } as const;
    await sendSubscriberEmail({ ...ids, ...mail, locale: applied.locale, amountCents });
  } else if (applied.now === "active" && (applied.was === "late" || applied.was === "unpaid")) await markRecovered(db, r.tenant_id, applied.late);
  return "applied";
}

async function apply(r: Pick<Row, "id" | "tenant_id">, state: string, s?: PayPalSubscription): Promise<Applied> {
  const name = (x?: string) => x?.trim().slice(0, 60) || null;
  const a = check(await adminClient().rpc("paypal_apply", {
    p_tenant: r.tenant_id, p_sub: r.id, p_state: state, p_until: s?.billing_info?.next_billing_time ?? null, p_plan: s?.plan_id ?? null,
    p_email: normEmail(s?.subscriber?.email_address), p_first: name(s?.subscriber?.name?.given_name), p_last: name(s?.subscriber?.name?.surname),
  } as never)) as unknown as Applied;
  if (a.result === "applied" && a.now === "ended") {
    await stopReminders(adminClient(), r.tenant_id, a.subscriber);
    await sendSubscriberEmail({ tenantId: r.tenant_id, subscriberId: a.subscriber, kind: "ended", ref: r.id, locale: a.locale });
  }
  return a;
}

async function isPaper(offerId: string | null) {
  if (!offerId) return false;
  const { data } = await adminClient().from("offers").select("print").eq("id", offerId).maybeSingle();
  return !!(data as { print: boolean } | null)?.print;
}

// ===== S'abonner =====

type Sold = Pick<Offer, "id" | "kind" | "name" | "price_cents" | "intro_price_cents" | "intro_periods">;
/** Formule PayPal de l'offre, créée au premier achat puis réutilisée. Prix, nom ou TVA changés : une nouvelle. */
async function ensurePlan(p: PayPal, tenant: { id: string; name: string; locale: string; vat_bps: number | null }, offer: Sold): Promise<string> {
  const db = adminClient();
  const t = await getTranslations({ locale: isLocale(tenant.locale) ? tenant.locale : defaultLocale, namespace: "offer" });
  const body = planBody({ productId: p.productId, name: `${tenant.name} · ${offer.name ?? t(offer.kind)}`, offer, vat: tenant.vat_bps });
  const fingerprint = createHash("sha256").update(JSON.stringify([offer.id, body])).digest("hex");
  const known = check(await db.from("paypal_plans").select("plan_id").eq("tenant_id", tenant.id).eq("fingerprint", fingerprint).maybeSingle()) as { plan_id: string } | null;
  if (known) return known.plan_id;
  const plan = await p.createPlan(body, fingerprint.slice(0, 32));
  check(await db.from("paypal_plans").upsert({ tenant_id: tenant.id, fingerprint, plan_id: plan.id } as never));
  return plan.id;
}

type Seller = { id: string; name: string; locale: string; vat_bps: number | null };
/** Crée l'abonnement et renvoie la page où le lecteur donne son accord. Rien n'est actif tant que PayPal ne l'a pas confirmé. */
export async function startSubscription(i: { tenant: Seller; offer: Sold; paper: boolean; journey: Record<string, string>; locale: Locale; base: string }): Promise<string> {
  const db = adminClient();
  const p = await paypalFor(i.tenant.id);
  const planId = await ensurePlan(p, i.tenant, i.offer);
  const id = randomUUID();
  // Inscrit d'abord : si la réponse se perd, l'appel de PayPal retrouve la demande par son numéro
  check(await db.from("paypal_subscriptions").insert({
    id, tenant_id: i.tenant.id, offer_id: i.offer.id, live: p.live, plan_id: planId, locale: i.locale, period: i.offer.kind, price_cents: i.offer.price_cents, journey: i.journey,
  } as never));
  const s = await p.subscribe({
    plan_id: planId, custom_id: id,
    application_context: {
      brand_name: i.tenant.name.slice(0, 127), locale: paypalLocale[i.locale], user_action: "SUBSCRIBE_NOW",
      shipping_preference: i.paper ? "GET_FROM_FILE" : "NO_SHIPPING", return_url: `${i.base}?pp=${id}`, cancel_url: i.base,
    },
  }, id);
  check(await db.from("paypal_subscriptions").update({ paypal_id: s.id } as never).eq("id", id));
  const url = approveUrl(s.links);
  if (!url) throw new Error("approve url");
  return url;
}

/** Retour du lecteur. Le numéro de demande, impossible à deviner, ne donne accès à rien d'autre qu'à cette réponse. */
export async function subscriptionResult(tenantId: string, id: string): Promise<"paid" | "waiting" | "failed"> {
  try {
    const r = await row(tenantId, id);
    if (!r) return "failed";
    if (r.status !== "pending") return "paid";
    const done = await refresh(await paypalFor(tenantId), r);
    return done === "applied" ? "paid" : done === "dropped" ? "failed" : "waiting";
  } catch (e) {
    console.error("paypal: return not checked", reason(e));
    return "waiting"; // l'appel de PayPal prendra le relais
  }
}

// ===== Décisions du lecteur ou du média =====

export type Decision = { status: "active" | "paused" | "cancelled"; cancelAtEnd: boolean } | "ended";
/**
 * Même règle que chez Stripe : la période payée va à son terme, sauf si rien n'est payé. PayPal ne sait pas annuler une résiliation.
 */
export async function decide(tenantId: string, id: string, wanted: "active" | "paused" | "cancelled"): Promise<Decision> {
  const db = adminClient();
  const p = await paypalFor(tenantId);
  let r = await row(tenantId, id);
  if (!r?.paypal_id || r.status === "pending") return "ended";
  await refresh(p, r); // la fin de la période payée n'est plus donnée une fois l'abonnement résilié
  r = (await row(tenantId, id))!;
  const act = async (what: "cancel" | "suspend" | "activate", why: string) => {
    try {
      await p.act(r!.paypal_id!, what, why);
    } catch (e) {
      if (!(e instanceof PayPalError && e.status === 422)) throw e; // déjà dans cet état : la relecture tranche
    }
  };
  if (r.status === "ending") return wanted === "cancelled" ? { status: "active", cancelAtEnd: true } : "ended";
  if (r.status === "ended") return "ended";
  if (wanted === "cancelled") {
    await act("cancel", "Cancelled in Klubo");
    await refresh(p, r);
  } else if (wanted === "paused") {
    if (r.status !== "paused") {
      check(await db.from("paypal_subscriptions").update({ held: true } as never).eq("id", r.id));
      try {
        await act("suspend", "Paused by the publisher");
      } catch (e) {
        await db.from("paypal_subscriptions").update({ held: false } as never).eq("id", r.id);
        throw e;
      }
      await refresh(p, { ...r, held: true });
    }
  } else {
    if (r.status === "unpaid") return "ended"; // rien n'est payé : pas d'accès offert
    if (r.status === "paused") {
      await act("activate", "Resumed by the publisher");
      await refresh(p, r);
    }
  }
  const end = await row(tenantId, id);
  if (!end || end.status === "ended") return wanted === "cancelled" ? { status: "cancelled", cancelAtEnd: false } : "ended";
  const now = { status: end.status === "paused" ? "paused" : end.status === "unpaid" ? "cancelled" : "active", cancelAtEnd: end.status === "ending" } as const;
  if (wanted === "cancelled" ? !now.cancelAtEnd : now.status !== wanted) throw new Error("not applied");
  return now;
}

/** Règle l'impayé puis relance l'abonnement que PayPal avait suspendu. Faux si PayPal refuse encore. */
export async function settleBalance(tenantId: string, id: string): Promise<boolean> {
  const p = await paypalFor(tenantId);
  const r = await row(tenantId, id);
  if (!r?.paypal_id || r.status !== "unpaid") throw new Error("nothing due");
  const s = await p.subscription(r.paypal_id);
  if (s.status === "SUSPENDED") {
    try {
      const due = s.billing_info?.outstanding_balance;
      // Même numéro dans la même minute : un double clic ne paie pas deux fois
      if (due && centsOf(due) > 0) await p.capture(r.paypal_id, due, `${r.id.slice(0, 24)}-${Math.floor(Date.now() / 60_000)}`);
    } catch (e) {
      if (e instanceof PayPalError && e.status === 422) return false;
      throw e;
    }
    await p.act(r.paypal_id, "activate", "Balance paid");
  }
  await refresh(p, r);
  return (await row(tenantId, id))?.status === "active";
}

/** Demande une autre formule : le lecteur l'accepte chez PayPal, elle commence à la prochaine échéance. */
export async function switchUrl(tenantId: string, id: string, offer: Omit<Sold, "intro_price_cents" | "intro_periods">, locale: Locale, account: string): Promise<string> {
  const db = adminClient();
  const p = await paypalFor(tenantId);
  const [r, t] = await Promise.all([row(tenantId, id), db.from("tenants").select("id, name, locale, vat_bps").eq("id", tenantId).single()]);
  if (!r?.paypal_id || r.status !== "active") throw new Error("not active");
  const tenant = check(t) as unknown as Seller;
  const planId = await ensurePlan(p, tenant, { ...offer, intro_price_cents: null, intro_periods: null }); // le prix de bienvenue est pour les nouveaux
  const saved = check(await db.from("paypal_subscriptions").update({ next_offer_id: offer.id, next_plan_id: planId, next_period: offer.kind, next_cents: offer.price_cents } as never).eq("id", r.id).eq("next_ok", false).select("id")) as unknown[];
  if (!saved.length) throw new Error("already planned");
  const revised = await p.revise(r.paypal_id, {
    plan_id: planId,
    application_context: { brand_name: tenant.name.slice(0, 127), locale: paypalLocale[locale], shipping_preference: (await isPaper(offer.id)) ? "GET_FROM_FILE" : "NO_SHIPPING", return_url: `${account}?switched=${r.id}`, cancel_url: account },
  });
  const url = approveUrl(revised.links);
  if (!url) throw new Error("approve url");
  return url;
}

/**
 * Retour du changement de formule : `ok` quand PayPal donne la nouvelle formule comme acceptée. L'abonnement doit être l'un de ceux du lecteur.
 * `tell` n'est vrai qu'une fois, pour n'envoyer qu'une confirmation même si la page est rechargée.
 */
export async function switchResult(tenantId: string, subscriberId: string, id: string): Promise<{ ok: boolean; tell: { kind: Period; cents: number; on: string } | null }> {
  const r = await row(tenantId, id);
  if (!r || r.subscriber_id !== subscriberId) return { ok: false, tell: null };
  await refresh(await paypalFor(tenantId), r);
  const db = adminClient();
  const after = check(await db.from("paypal_subscriptions").select("next_ok, next_period, next_cents, switch_on").eq("id", id).maybeSingle()) as { next_ok: boolean; next_period: Period; next_cents: number; switch_on: string } | null;
  if (!after?.next_ok) return { ok: false, tell: null };
  const first = check(await db.from("paypal_subscriptions").update({ next_told: true } as never).eq("id", id).eq("next_told", false).select("id")) as unknown[];
  return { ok: true, tell: first.length ? { kind: after.next_period, cents: after.next_cents, on: after.switch_on } : null };
}

/** Arrête tous les abonnements d'une personne avant de l'anonymiser. */
export async function cancelAll(tenantId: string, subscriberId: string) {
  const rows = check(await adminClient().from("paypal_subscriptions").select("paypal_id").eq("tenant_id", tenantId).eq("subscriber_id", subscriberId).in("status", ["active", "late", "unpaid", "paused"]).not("paypal_id", "is", null)) as unknown as { paypal_id: string }[];
  if (!rows.length) return;
  const p = await paypalFor(tenantId);
  for (const { paypal_id } of rows) {
    try {
      await p.act(paypal_id, "cancel", "Cancelled in Klubo");
    } catch (e) {
      if (!(e instanceof PayPalError && (e.status === 404 || e.status === 422))) throw e;
      // 422 : déjà résilié, ou refus. On n'efface que si PayPal dit bien que c'est fini.
      if (e.status === 422 && stateOf(await p.subscription(paypal_id)) !== "cancelled") throw e;
    }
  }
}

// ===== Appels de PayPal et passage quotidien =====

type Event = { event_type?: string; resource?: { id?: string; custom_id?: string; billing_agreement_id?: string; sale_id?: string } };
/** « Quelque chose a changé » : on retrouve l'abonnement, puis on relit tout chez PayPal. Faux si la signature n'est pas bonne. */
export async function handlePayPalEvent(tenantId: string, headers: Headers, raw: string): Promise<boolean> {
  const event = JSON.parse(raw) as Event;
  const p = await paypalFor(tenantId);
  if (!(await p.verified(headers, raw))) return false;
  const db = adminClient();
  const res = event.resource ?? {};
  const type = event.event_type ?? "";
  const mine = () => db.from("paypal_subscriptions").select(ROW).eq("tenant_id", tenantId).eq("live", p.live);
  let r: Row | null = null;
  if (type.startsWith("BILLING.SUBSCRIPTION.") && res.id) {
    r = check(await mine().eq("paypal_id", res.id).maybeSingle()) as unknown as Row | null;
    // Abonnement accepté alors que la réponse de sa création s'était perdue
    if (!r && res.custom_id && /^[0-9a-f-]{36}$/.test(res.custom_id)) {
      r = check(await db.from("paypal_subscriptions").update({ paypal_id: res.id } as never).eq("tenant_id", tenantId).eq("live", p.live).eq("id", res.custom_id).is("paypal_id", null).eq("status", "pending").select(ROW).maybeSingle()) as unknown as Row | null;
    }
  } else if (type.startsWith("PAYMENT.SALE.")) {
    if (res.billing_agreement_id) r = check(await mine().eq("paypal_id", res.billing_agreement_id).maybeSingle()) as unknown as Row | null;
    else {
      const sale = check(await db.from("payments").select("id, subscriber_id").eq("tenant_id", tenantId).eq("provider", "paypal").eq("provider_ref", res.sale_id ?? res.id ?? "").maybeSingle()) as unknown as { id: string; subscriber_id: string } | null;
      if (sale) r = check(await mine().eq("subscriber_id", sale.subscriber_id).order("created_at", { ascending: false }).limit(1).maybeSingle()) as unknown as Row | null;
    }
  }
  if (r) await refresh(p, r);
  return true;
}

/** Passage quotidien : fins de période, appels perdus, impayés anciens. Ce qui n'a pas pu se faire est repris le lendemain. */
export async function runPayPal(budgetMs = 240_000) {
  const stats = { checked: 0, ended: 0, errors: 0 };
  const db = adminClient();
  const until = Date.now() + budgetMs;
  const live = paypalLive();
  const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

  // 1. Résiliés arrivés au bout de leur période : rien à demander à PayPal
  const over = check(await db.from("paypal_subscriptions").select(ROW).eq("live", live).eq("status", "ending").lte("paid_until", new Date().toISOString()).limit(1000)) as unknown as Row[];
  for (const r of over) {
    try {
      const a = await apply(r, "cancelled");
      if (a.result === "applied" && a.now === "ended") stats.ended++;
    } catch (e) {
      stats.errors++;
      console.error("paypal: end failed", reason(e));
    }
  }

  // 2. Tout ce qui devrait avoir bougé, et les autres une fois par semaine. Les plus anciens d'abord.
  const accounts = new Map<string, PayPal | null>();
  const rows = check(await db.from("paypal_subscriptions").select(ROW).eq("live", live).not("paypal_id", "is", null).in("status", ["pending", "active", "late", "unpaid", "paused"])
    .or(`status.in.(pending,late,unpaid),paid_until.lte.${new Date().toISOString()},checked_at.lte.${ago(7)}`)
    .lte("checked_at", new Date(Date.now() - 36e5).toISOString()).order("checked_at").limit(3000)) as unknown as Row[];
  for (const r of rows) {
    if (Date.now() > until) break;
    try {
      if (!accounts.has(r.tenant_id)) {
        accounts.set(r.tenant_id, await paypalFor(r.tenant_id).catch((e) => {
          if (!(e instanceof PayPalNotConnected)) console.error("paypal: account unavailable", r.tenant_id, reason(e));
          return null;
        }));
      }
      const p = accounts.get(r.tenant_id);
      if (!p) continue;
      await refresh(p, r);
      // Impayé depuis 30 jours : PayPal n'essaie plus, l'abonnement se ferme
      if (r.status === "unpaid" && r.late_since && Date.parse(r.late_since) < Date.now() - 30 * DAY && (await row(r.tenant_id, r.id))?.status === "unpaid") await decide(r.tenant_id, r.id, "cancelled").catch((e) => { if (reason(e) !== "not applied") throw e; });
      stats.checked++;
    } catch (e) {
      stats.errors++; // un abonné en erreur ne bloque pas les autres
      console.error("paypal: check failed", reason(e));
    }
  }

  // 3. Demandes jamais acceptées : la page d'accord de PayPal n'est plus valable depuis longtemps
  check(await db.from("paypal_subscriptions").delete().eq("status", "pending").lt("created_at", ago(30)));
  return stats;
}
