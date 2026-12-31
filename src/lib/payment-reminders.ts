import "server-only";
import Stripe from "stripe";
import { adminClient } from "@/lib/supabase/admin";
import { emailConfigured } from "@/lib/email";
import { stripe } from "@/lib/stripe";
import { sendSubscriberEmail } from "@/lib/subscriber-emails";
import { stripeLive } from "@/lib/server-env";

// Relances de paiement. Le premier e-mail part dès le refus (webhook) ; ensuite 3 rappels, à J+3, J+7 et J+12,
// donc avant la fin des nouvelles tentatives de Stripe (2 semaines par défaut).
// Avant chaque envoi, la facture est relue chez Stripe : on ne relance jamais quelqu'un qui a déjà payé.
const GAPS = [3, 4, 5]; // jours d'attente avant les rappels 1, 2 et 3
const GIVE_UP_DAYS = 30;
const DAY = 864e5;

type Db = ReturnType<typeof adminClient>;
/** Un impayé PayPal est désigné par son abonnement dans Klubo et sa date ; une facture Stripe par « in_… ». */
const paypalSub = (invoiceId: string) => /^([0-9a-f-]{36}):\d{14}$/.exec(invoiceId)?.[1];

/** Une échéance Stancer est désignée par « stancer:<numéro> ». */
const stancerCharge = (invoiceId: string) => /^stancer:([0-9a-f-]{36})$/.exec(invoiceId)?.[1];

type Row = { id: string; tenant_id: string; subscriber_id: string; invoice_id: string; amount_cents: number; step: number; failed_at: string };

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

async function remind(db: Db, r: Row, account: string | undefined, now: number): Promise<"sent" | "closed" | "retry"> {
  const close = async (status: "recovered" | "stopped") => {
    check(await db.from("payment_reminders").update(closed(status)).eq("id", r.id).eq("status", "open"));
    return "closed" as const;
  };
  if (now - Date.parse(r.failed_at) > GIVE_UP_DAYS * DAY) return close("stopped");

  const sendStep = async (mail: { locale?: string | null; amountCents: number; currency?: string; payUrl?: string | null; paypal?: "late" }) => {
    const step = r.step + 1;
    const outcome = await sendSubscriberEmail({ tenantId: r.tenant_id, subscriberId: r.subscriber_id, kind: "payment_reminder", step, ref: `${r.invoice_id}:${step}`, ...mail });
    if (outcome === "failed") return "retry" as const; // nouvel essai demain
    if (outcome === "skipped") return close("stopped"); // aucune adresse à qui écrire
    const gap = GAPS[step];
    check(await db.from("payment_reminders").update({ step, next_on: gap ? day(now + gap * DAY) : null } as never).eq("id", r.id).eq("status", "open"));
    return "sent" as const;
  };

  // PayPal : l'état en base vient d'être relu par le passage de 3 h
  const paypal = paypalSub(r.invoice_id);
  if (paypal) {
    const { data, error } = await db.from("paypal_subscriptions").select("status, locale").eq("id", paypal).eq("tenant_id", r.tenant_id).maybeSingle();
    if (error) throw new Error(error.message);
    const s = data as { status: string; locale: string } | null;
    if (s?.status !== "late") return close(s?.status === "active" ? "recovered" : "stopped");
    return sendStep({ locale: s.locale, amountCents: r.amount_cents, paypal: "late" });
  }

  const charge = stancerCharge(r.invoice_id);
  if (charge) {
    const { data, error } = await db.from("stancer_charges").select("status, amount_cents, stancer_subscriptions(locale)").eq("id", charge).eq("tenant_id", r.tenant_id).maybeSingle();
    if (error) throw new Error(error.message);
    const c = data as unknown as { status: string; amount_cents: number; stancer_subscriptions: { locale: string } | null } | null;
    if (c?.status === "open") return "retry"; // un nouvel essai est en route : on n'écrit pas aujourd'hui
    if (c?.status !== "failed") return close(c?.status === "paid" ? "recovered" : "stopped");
    return sendStep({ locale: c.stancer_subscriptions?.locale, amountCents: c.amount_cents });
  }

  let inv: Stripe.Invoice;
  try {
    inv = await stripe().invoices.retrieve(r.invoice_id, {}, { stripeAccount: account });
  } catch (e) {
    if (e instanceof Stripe.errors.StripeInvalidRequestError) return close("stopped"); // facture supprimée
    throw e;
  }
  if (inv.status === "paid") return close("recovered");
  if (inv.status !== "open") return close("stopped");

  return sendStep({ locale: inv.parent?.subscription_details?.metadata?.klubo_locale, amountCents: inv.amount_remaining, currency: inv.currency, payUrl: inv.hosted_invoice_url });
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
    .select("id, tenant_id, subscriber_id, invoice_id, amount_cents, step, failed_at, tenants!inner(reminders_enabled), subscribers!inner(status)")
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
    if (!account && !paypalSub(r.invoice_id) && !stancerCharge(r.invoice_id)) continue;
    try {
      stats[await remind(db, r, account, now)]++;
    } catch (e) {
      stats.retry++; // une facture en erreur ne bloque pas les autres
      console.error("payment reminder failed", e instanceof Error ? e.message : "unknown");
    }
  }
  return stats;
}
