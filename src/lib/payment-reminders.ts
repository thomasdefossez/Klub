import "server-only";
import Stripe from "stripe";
import { adminClient } from "@/lib/supabase/admin";
import { emailConfigured } from "@/lib/email";
import { stripe } from "@/lib/stripe";
import { sendSubscriberEmail } from "@/lib/subscriber-emails";
import { stripeLive } from "@/lib/server-env";

// Relances de paiement. Le premier e-mail part dès le refus (webhook) ; ensuite 3 rappels, à J+3, J+7 et J+12,
// donc avant la fin des nouvelles tentatives de Stripe (2 semaines par défaut).
// Avant chaque envoi, la facture est relue chez Stripe (ou l'échéance Mollie dans Klubo) : on ne relance jamais quelqu'un qui a déjà payé.
const GAPS = [3, 4, 5]; // jours d'attente avant les rappels 1, 2 et 3
const GIVE_UP_DAYS = 30;
const DAY = 864e5;

type Db = ReturnType<typeof adminClient>;
/** Une échéance Mollie est désignée par son numéro dans Klubo, une facture Stripe par « in_… ». */
const isMollie = (invoiceId: string) => /^[0-9a-f-]{36}$/.test(invoiceId);

type Row = { id: string; tenant_id: string; subscriber_id: string; invoice_id: string; step: number; failed_at: string };

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const cronSecret = () => (process.env.CRON_SECRET ?? "").trim();
export const isCronRequest = (authorization: string | null) => cronSecret().length >= 16 && authorization === `Bearer ${cronSecret()}`;
export const remindersReady = () => emailConfigured() && cronSecret().length >= 16;

const check = ({ error }: { error: { message: string } | null }) => {
  if (error) throw new Error(error.message);
};

/** Premier refus d'une facture : programme les rappels. Les refus suivants de la même facture ne changent rien. */
export async function openReminders(db: Db, p: { tenantId: string; subscriberId: string; invoiceId: string; amountCents: number; failedAt: number }) {
  check(await db.from("payment_reminders").upsert(
    {
      tenant_id: p.tenantId,
      subscriber_id: p.subscriberId,
      invoice_id: p.invoiceId,
      amount_cents: p.amountCents,
      failed_at: new Date(p.failedAt).toISOString(),
      next_on: day(p.failedAt + GAPS[0] * DAY),
    } as never,
    { onConflict: "invoice_id", ignoreDuplicates: true },
  ));
}

const closed = (status: "recovered" | "stopped") => ({ status, next_on: null, closed_at: new Date().toISOString() }) as never;

/** Facture payée : plus aucun rappel, et le montant compte comme récupéré. */
export async function markRecovered(db: Db, tenantId: string, invoiceId: string) {
  check(await db.from("payment_reminders").update(closed("recovered")).eq("tenant_id", tenantId).eq("invoice_id", invoiceId).neq("status", "recovered"));
}

/** Abonnement terminé : on n'envoie plus rien. */
export async function stopReminders(db: Db, tenantId: string, subscriberId: string) {
  check(await db.from("payment_reminders").update(closed("stopped")).eq("tenant_id", tenantId).eq("subscriber_id", subscriberId).eq("status", "open"));
}

type Due = { state: "due"; locale?: string | null; amountCents: number; currency: string; payUrl?: string | null } | { state: "paid" | "gone" | "waiting" };

/** L'état réel de ce qui est dû. `waiting` : un nouvel essai est en route, on n'écrit pas aujourd'hui. */
async function dueNow(db: Db, r: Row, account: string | undefined): Promise<Due> {
  if (isMollie(r.invoice_id)) {
    const { data, error } = await db.from("mollie_charges").select("status, amount_cents, mollie_subscriptions(locale)").eq("id", r.invoice_id).eq("tenant_id", r.tenant_id).maybeSingle();
    if (error) throw new Error(error.message);
    const c = data as unknown as { status: string; amount_cents: number; mollie_subscriptions: { locale: string } | null } | null;
    if (c?.status === "failed") return { state: "due", locale: c.mollie_subscriptions?.locale, amountCents: c.amount_cents, currency: "eur" };
    return { state: c?.status === "paid" ? "paid" : c?.status === "open" ? "waiting" : "gone" };
  }
  let inv: Stripe.Invoice;
  try {
    inv = await stripe().invoices.retrieve(r.invoice_id, {}, { stripeAccount: account });
  } catch (e) {
    if (e instanceof Stripe.errors.StripeInvalidRequestError) return { state: "gone" }; // facture supprimée
    throw e;
  }
  if (inv.status !== "open") return { state: inv.status === "paid" ? "paid" : "gone" };
  return { state: "due", locale: inv.parent?.subscription_details?.metadata?.klubo_locale, amountCents: inv.amount_remaining, currency: inv.currency, payUrl: inv.hosted_invoice_url };
}

async function remind(db: Db, r: Row, account: string | undefined, now: number): Promise<"sent" | "closed" | "retry"> {
  const close = async (status: "recovered" | "stopped") => {
    check(await db.from("payment_reminders").update(closed(status)).eq("id", r.id).eq("status", "open"));
    return "closed" as const;
  };
  if (now - Date.parse(r.failed_at) > GIVE_UP_DAYS * DAY) return close("stopped");

  const due = await dueNow(db, r, account);
  if (due.state === "waiting") return "retry";
  if (due.state !== "due") return close(due.state === "paid" ? "recovered" : "stopped");

  const step = r.step + 1;
  const outcome = await sendSubscriberEmail({
    tenantId: r.tenant_id,
    subscriberId: r.subscriber_id,
    kind: "payment_reminder",
    step,
    ref: `${r.invoice_id}:${step}`,
    locale: due.locale,
    amountCents: due.amountCents,
    currency: due.currency,
    payUrl: due.payUrl,
  });
  if (outcome === "failed") return "retry"; // nouvel essai demain
  if (outcome === "skipped") return close("stopped"); // aucune adresse à qui écrire
  const gap = GAPS[step];
  check(await db.from("payment_reminders").update({ step, next_on: gap ? day(now + gap * DAY) : null } as never).eq("id", r.id).eq("status", "open"));
  return "sent";
}

/** Passage quotidien : envoie les rappels du jour. Ce qui n'a pas pu partir reste programmé pour le lendemain. */
export async function runReminders(now = Date.now(), budgetMs = 240_000) {
  const stats = { sent: 0, closed: 0, retry: 0 };
  if (!emailConfigured()) return stats;
  const db = adminClient();
  const start = Date.now();
  // On ne relance que les abonnés encore actifs, dans les comptes où l'option est allumée.
  const { data, error } = await db
    .from("payment_reminders")
    .select("id, tenant_id, subscriber_id, invoice_id, step, failed_at, tenants!inner(reminders_enabled), subscribers!inner(status)")
    .eq("status", "open")
    .lte("next_on", day(now))
    .eq("tenants.reminders_enabled", true)
    .eq("subscribers.status", "active")
    .order("next_on")
    .limit(1000);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as Row[];
  if (!rows.length) return stats;

  const { data: accs, error: accError } = await db.from("stripe_accounts").select("tenant_id, account_id").eq("livemode", stripeLive()).in("tenant_id", [...new Set(rows.map((r) => r.tenant_id))]);
  if (accError) throw new Error(accError.message);
  const accounts = new Map(((accs ?? []) as { tenant_id: string; account_id: string }[]).map((a) => [a.tenant_id, a.account_id]));

  for (const r of rows) {
    if (Date.now() - start > budgetMs) break;
    const account = accounts.get(r.tenant_id);
    if (!account && !isMollie(r.invoice_id)) continue;
    try {
      stats[await remind(db, r, account, now)]++;
    } catch (e) {
      stats.retry++; // une facture en erreur ne bloque pas les autres
      console.error("payment reminder failed", e instanceof Error ? e.message : "unknown");
    }
  }
  return stats;
}
