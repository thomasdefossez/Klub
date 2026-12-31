import "server-only";
import type Stripe from "stripe";
import { adminClient } from "@/lib/supabase/admin";
import { ensurePrice, stripe } from "@/lib/stripe";
import { uuidSchema } from "@/lib/validation";
import { PERIOD_MONTHS, type Offer } from "@/lib/offers";
import type { Site } from "@/lib/paywall";
import type { ReaderSub } from "@/lib/reader-account";
import { paypalStatus } from "@/lib/paypal";
import { stancerStatus } from "@/lib/stancer";
import { stripeLive } from "@/lib/server-env";

// Changement de formule par le lecteur.
// Payé par PayPal : accepté chez PayPal, il prend effet à la prochaine échéance, dans les deux sens (src/lib/paypal-billing.ts).
// Payé par Stancer : à la prochaine échéance aussi, sans rien valider ailleurs (src/lib/actions/reader.ts). Payé par Stripe :
// Mensuel vers annuel : tout de suite, une fois le paiement accepté. Annuel vers mensuel : à la fin de l'année déjà payée.

export type NextOffer = { id: string; kind: "month" | "year"; name: string | null; price_cents: number; stripe_price_id: string | null; stripe_price_cents: number | null };

const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : x?.id ?? undefined);

/** Le média peut-il encore encaisser par ce prestataire ? */
export async function selling(site: Site, provider: ReaderSub["provider"]): Promise<boolean> {
  const db = adminClient();
  const [{ data: t }, open] = await Promise.all([
    db.from("tenants").select("suspended_at").eq("id", site.tenantId).maybeSingle(),
    provider === "paypal"
      ? paypalStatus(site.tenantId).then((p) => !!p && !p.broken)
      : provider === "stancer" ? stancerStatus(site.tenantId).then((p) => !!p && !p.broken)
      : db.from("stripe_accounts").select("charges_enabled").eq("tenant_id", site.tenantId).eq("livemode", stripeLive()).maybeSingle().then(({ data }) => !!(data as { charges_enabled: boolean } | null)?.charges_enabled),
  ]);
  return !!t && !(t as { suspended_at: string | null }).suspended_at && open;
}

/**
 * L'offre à l'autre rythme (mensuel ou annuel), si elle est en vente. Mêmes conditions que la page d'abonnement : jamais une offre réservée à un lien.
 * S'il y en a plusieurs, la première créée ; et avec le papier seulement si le lecteur le reçoit déjà, pour ne rien lui retirer ni ajouter sans le dire.
 */
export async function nextOffer(site: Site, sub: ReaderSub): Promise<NextOffer | null> {
  if (!sub.switchable || (sub.interval !== "month" && sub.interval !== "year") || sub.currency !== "eur") return null;
  const db = adminClient();
  const mine = uuidSchema.safeParse(sub.offerId);
  const { data: current } = mine.success ? await db.from("offers").select("print").eq("id", mine.data).eq("tenant_id", site.tenantId).maybeSingle() : { data: null };
  const paper = !!(current as { print: boolean } | null)?.print;
  const [open, { data: off }] = await Promise.all([
    selling(site, sub.provider),
    db.from("offers").select("id, kind, name, price_cents, stripe_price_id, stripe_price_cents").eq("tenant_id", site.tenantId).eq("kind", sub.interval === "month" ? "year" : "month").eq("active", true).eq("link_only", false).eq("print", paper).gt("price_cents", 0).order("created_at").order("id").limit(1).maybeSingle(),
  ]);
  if (!open) return null;
  return off as NextOffer | null;
}

/** Montant à payer aujourd'hui pour passer à l'annuel, temps restant du mois déduit. `at` fige la date du calcul. */
export async function previewYearly(account: string, sub: ReaderSub, offer: NextOffer, at: number) {
  const price = await ensurePrice(offer, account);
  const inv = await stripe().invoices.createPreview(
    { customer: sub.customerId, subscription: sub.id, subscription_details: { items: [{ id: sub.itemId, price }], proration_behavior: "always_invoice", proration_date: at } },
    { stripeAccount: account },
  );
  return { price, amountCents: inv.amount_due };
}

/** Passe à l'annuel. Renvoie l'adresse de la facture si la banque refuse ou demande une validation : la formule ne change alors qu'une fois payée. */
export async function switchToYearly(account: string, sub: ReaderSub, price: string, at: number): Promise<{ payUrl: string | null }> {
  await releaseSchedule(account, sub);
  const updated = await stripe().subscriptions.update(
    sub.id,
    { items: [{ id: sub.itemId, price }], proration_behavior: "always_invoice", proration_date: at, payment_behavior: "pending_if_incomplete", expand: ["latest_invoice"] },
    { stripeAccount: account, idempotencyKey: `yearly-${sub.id}-${price}-${at}` },
  );
  if (!updated.pending_update) return { payUrl: null };
  const inv = updated.latest_invoice as Stripe.Invoice | null;
  if (!inv?.hosted_invoice_url?.startsWith("https://")) throw new Error("pending update without invoice");
  return { payUrl: inv.hosted_invoice_url };
}

/** Programme une autre offre à la fin de la période payée. */
export async function planOffer(account: string, sub: ReaderSub, offer: Pick<Offer, "id" | "kind" | "price_cents"> & Pick<NextOffer, "stripe_price_id" | "stripe_price_cents">) {
  const opt = { stripeAccount: account };
  const price = await ensurePrice(offer, account);
  await releaseSchedule(account, sub);
  const schedule = await stripe().subscriptionSchedules.create({ from_subscription: sub.id }, opt);
  try {
    // Stripe efface ce qu'on ne renvoie pas : la période en cours est recopiée, remises et taxes comprises.
    const now = schedule.phases[0]!;
    const shared = {
      discounts: now.discounts.map((d) => (d.discount ? { discount: idOf(d.discount) } : d.promotion_code ? { promotion_code: idOf(d.promotion_code) } : { coupon: idOf(d.coupon) })),
      default_tax_rates: (now.default_tax_rates ?? []).map((r) => r.id),
    };
    await stripe().subscriptionSchedules.update(
      schedule.id,
      {
        end_behavior: "release",
        proration_behavior: "none",
        metadata: { klubo_next: offer.kind, klubo_next_cents: String(offer.price_cents), klubo_next_offer: offer.id },
        phases: [
          { ...shared, items: now.items.map((i) => ({ price: idOf(i.price), quantity: i.quantity ?? 1 })), start_date: now.start_date, end_date: now.end_date, proration_behavior: "none" },
          { ...shared, items: [{ price, quantity: 1 }], duration: offer.kind === "year" ? { interval: "year", interval_count: 1 } : { interval: "month", interval_count: PERIOD_MONTHS[offer.kind] }, proration_behavior: "none" },
        ],
      },
      opt,
    );
  } catch (e) {
    await stripe().subscriptionSchedules.release(schedule.id, {}, opt).catch(() => console.error("reader plan: schedule left attached"));
    throw e;
  }
}

/** Détache la programmation : l'abonnement continue tel quel. Stripe l'exige avant de changer la formule ou de résilier. */
export async function releaseSchedule(account: string, sub: ReaderSub) {
  if (sub.scheduleId) await stripe().subscriptionSchedules.release(sub.scheduleId, {}, { stripeAccount: account });
}
