// Règles PayPal sans base ni réseau (testées dans tests/paypal.test.mjs).
import type { Offer, Period } from "./offers.ts";

type Money = { currency_code: string; value: string };
export type PayPalSubscription = {
  id: string;
  status: string;
  plan_id?: string;
  custom_id?: string;
  subscriber?: {
    email_address?: string;
    name?: { given_name?: string; surname?: string };
    shipping_address?: { name?: { full_name?: string }; address?: { address_line_1?: string; address_line_2?: string; admin_area_2?: string; postal_code?: string; country_code?: string } };
  };
  billing_info?: {
    outstanding_balance?: Money;
    failed_payments_count?: number;
    last_payment?: { amount?: Money; time?: string };
    last_failed_payment?: { amount?: Money; time?: string };
    next_billing_time?: string;
  };
};
export type PayPalTransaction = { id: string; status: string; time: string; amount_with_breakdown?: { gross_amount?: Money } };

export const eur = (cents: number): Money => ({ currency_code: "EUR", value: (cents / 100).toFixed(2) });
export const centsOf = (m: Money | null | undefined) => (m ? Math.round(Number(m.value) * 100) : 0);

/** État relu chez PayPal, dans les mots de Klubo (voir la migration 48). */
export type PayPalState = "pending" | "active" | "late" | "unpaid" | "paused" | "cancelled";

/** `held` : suspendu par le média depuis Klubo. Sinon, une suspension avec un impayé vient de PayPal, qui a cessé d'essayer. */
export function stateOf(s: PayPalSubscription, held = false): PayPalState {
  const b = s.billing_info;
  const at = (x?: string) => (x ? Date.parse(x) || 0 : 0);
  const due = centsOf(b?.outstanding_balance) > 0 || (b?.failed_payments_count ?? 0) > 0 || at(b?.last_failed_payment?.time) > at(b?.last_payment?.time);
  if (s.status === "ACTIVE") return due ? "late" : "active";
  if (s.status === "SUSPENDED") return due && !held ? "unpaid" : "paused";
  if (s.status === "CANCELLED" || s.status === "EXPIRED") return "cancelled";
  return "pending"; // APPROVAL_PENDING, APPROVED
}

/** Statut d'un mouvement dans l'historique de Klubo, ou `null` s'il n'est pas encore tranché. */
export function paymentStatus(status: string): "paid" | "failed" | "refunded" | null {
  const s = status.toUpperCase();
  if (s === "COMPLETED" || s === "PARTIALLY_REFUNDED") return "paid";
  if (s === "REFUNDED" || s === "REVERSED") return "refunded";
  return s === "DECLINED" || s === "DENIED" ? "failed" : null;
}

type Planned = Pick<Offer, "kind" | "price_cents" | "intro_price_cents" | "intro_periods">;
const frequency = (kind: Period) => (kind === "year" ? { interval_unit: "YEAR", interval_count: 1 } : { interval_unit: "MONTH", interval_count: kind === "quarter" ? 3 : 1 });

/** Formule PayPal. Le prix de bienvenue est une période d'essai, payante ou gratuite. `vat` en centièmes de point, comprise dans le prix. */
export function planBody(p: { productId: string; name: string; offer: Planned; vat: number | null }) {
  const { offer } = p;
  const intro = offer.intro_price_cents !== null && offer.intro_periods ? { cents: offer.intro_price_cents, cycles: offer.intro_periods } : null;
  const cycle = (tenure_type: "TRIAL" | "REGULAR", sequence: number, total_cycles: number, cents: number) => ({
    frequency: frequency(offer.kind), tenure_type, sequence, total_cycles, ...(cents > 0 && { pricing_scheme: { fixed_price: eur(cents) } }),
  });
  return {
    product_id: p.productId,
    name: p.name.slice(0, 127),
    status: "ACTIVE",
    billing_cycles: [...(intro ? [cycle("TRIAL", 1, intro.cycles, intro.cents)] : []), cycle("REGULAR", intro ? 2 : 1, 0, offer.price_cents)],
    // Trois essais en 10 jours (le jour dit, puis tous les 5 jours) ; s'ils échouent, PayPal suspend l'abonnement
    payment_preferences: { auto_bill_outstanding: true, payment_failure_threshold: 1 },
    ...(p.vat ? { taxes: { percentage: String(p.vat / 100), inclusive: true } } : {}),
  };
}

export const paypalLocale = { en: "en-GB", fr: "fr-FR", it: "it-IT", es: "es-ES", de: "de-DE" } as const;

/** Page où le lecteur donne son accord : seule adresse de PayPal vers laquelle on l'envoie. */
export function approveUrl(links: { href: string; rel: string }[] | undefined): string | null {
  try {
    const u = new URL(links?.find((l) => l.rel === "approve")?.href ?? "");
    return u.protocol === "https:" && (u.hostname === "paypal.com" || u.hostname.endsWith(".paypal.com")) ? u.href : null;
  } catch {
    return null;
  }
}

/** Clés collées par le média : espaces et retours à la ligne du copier-coller retirés. `null` si ça n'y ressemble pas. */
export function cleanKey(raw: unknown): string | null {
  const k = typeof raw === "string" ? raw.trim() : "";
  return /^[A-Za-z0-9_-]{40,120}$/.test(k) ? k : null;
}
