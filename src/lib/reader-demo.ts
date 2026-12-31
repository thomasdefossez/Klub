import type { ReaderInvoice, ReaderSub } from "@/lib/reader-account";
import type { NextOffer } from "@/lib/reader-plan";
import type { Offer, Period } from "@/lib/offers";

// Visite « Voir comme un lecteur » (/reader) : un abonné d'exemple, fabriqué à l'affichage. Rien n'est lu chez le prestataire
// de paiement ni écrit en base : l'étape et les choix de la visite sont dans l'adresse de la page.

export const WALK = ["article", "offers", "pay", "welcome", "read", "account"] as const;
export type WalkStep = (typeof WALK)[number];
export const DEMO_STATES = ["active", "ending", "planned", "given", "pausing", "cheaper"] as const;
/** given : mois offert ; pausing : pause prévue ; cheaper : passage prévu à l'offre moins chère */
export type DemoState = (typeof DEMO_STATES)[number];

const base = { name: null, perks: [], intro_price_cents: null, intro_periods: null, link_only: false, print: false, print_by: "auto", active: true } as const;
/** Montrées tant que le média n'a aucune offre en vente */
export const EXAMPLE_OFFERS: Offer[] = [
  { ...base, perks: [], id: "example-month", kind: "month", price_cents: 799 },
  { ...base, perks: [], id: "example-year", kind: "year", price_cents: 7900 },
];

const MONTHS: Record<Period, number> = { month: 1, quarter: 3, year: 12 };
/** Même jour, n mois plus tard ; dernier jour du mois s'il est plus court */
export function addMonths(from: Date, n: number) {
  const d = new Date(from);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(from.getUTCDate(), last));
  return d;
}
const seconds = (d: Date) => Math.floor(d.getTime() / 1000);

/** Payé aujourd'hui : le prix de bienvenue s'il y en a un */
export const firstPayment = (o: Offer) => (o.intro_price_cents !== null && o.intro_periods ? o.intro_price_cents : o.price_cents);

/** L'offre à l'autre rythme. Même règle que nextOffer (reader-plan.ts) : la première en vente, avec ou sans papier comme la sienne. */
export function otherOffer(offers: Offer[], mine: Offer): NextOffer | null {
  if (mine.kind === "quarter") return null;
  const kind = mine.kind === "month" ? "year" : "month";
  const o = offers.find((x) => x.kind === kind && x.print === mine.print && !x.link_only);
  return o ? { id: o.id, kind, name: o.name, price_cents: o.price_cents, stripe_price_id: null, stripe_price_cents: null } : null;
}

export function demoSub(o: Offer, provider: ReaderSub["provider"], state: DemoState, next: Pick<NextOffer, "price_cents"> & { kind: Period } | null, now: Date, pauseMonths = 1): ReaderSub {
  const planned = (state === "planned" || state === "cheaper") && next;
  const end = addMonths(now, MONTHS[o.kind]);
  return {
    id: "example", provider, customerId: "", state: state === "ending" ? "ending" : "active", unpaid: false, settle: false,
    resumable: provider !== "paypal", interval: o.kind, offerId: o.id, amountCents: o.price_cents, currency: "eur",
    until: seconds(state === "given" ? addMonths(end, 1) : end),
    card: provider === "paypal" ? null : { brand: "visa", last4: "4242", month: 12, year: now.getUTCFullYear() + 3 },
    itemId: "", scheduleId: null, plannedCents: planned ? next.price_cents : null, plannedTo: planned ? next.kind : null, awaiting: false,
    switchable: state === "active", stayable: state === "active", pause: state === "pausing" ? { from: seconds(end), until: seconds(addMonths(end, pauseMonths)) } : null,
  };
}

/** Avec Stripe, l'annuel se paie tout de suite, moins le mois à peine commencé ; sinon, à la prochaine échéance. */
export function demoRecap(s: ReaderSub, mine: Offer, next: NextOffer, now: Date) {
  const at = seconds(now);
  if (next.kind === "month" || s.provider !== "stripe") return { at, amountCents: next.price_cents, next: s.until! };
  return { at, amountCents: Math.max(0, next.price_cents - firstPayment(mine)), next: seconds(addMonths(now, 12)) };
}

/** Seul Stripe fournit une facture en PDF. */
export function demoInvoices(o: Offer, provider: ReaderSub["provider"], now: Date): ReaderInvoice[] {
  const amountCents = firstPayment(o);
  return amountCents > 0 ? [{ id: "example", date: seconds(now), amountCents, currency: "eur", paid: true, pdf: provider === "stripe" ? "example" : null, payUrl: null }] : [];
}
