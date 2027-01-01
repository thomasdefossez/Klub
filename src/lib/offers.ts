// Offres d'un média : règles partagées par le formulaire, la page d'abonnement et Stripe. Sans dépendance serveur (testé par npm test).
export const PERIODS = ["month", "quarter", "year"] as const;
export type Period = (typeof PERIODS)[number];
export const isPeriod = (x: unknown): x is Period => PERIODS.includes(x as Period);
export const PERIOD_MONTHS: Record<Period, number> = { month: 1, quarter: 3, year: 12 };
export const PER = { month: "pub.perMonth", quarter: "pub.perQuarter", year: "pub.perYear" } as const;
/** Durées proposées pour le prix de bienvenue, en nombre de paiements */
export const INTRO_PERIODS: Record<Period, readonly number[]> = { month: [1, 2, 3, 6], quarter: [1, 2], year: [1] };
export const NAME_MAX = 40;
export const PERK_MAX = 60;
export const PERKS = 3;
/** Stripe refuse un paiement par carte plus petit */
export const MIN_CENTS = 50;

export const PRINT_BY = ["auto", "post", "carrier"] as const;
export type PrintBy = (typeof PRINT_BY)[number];
export const isPrintBy = (x: unknown): x is PrintBy => PRINT_BY.includes(x as PrintBy);

export type Offer = {
  id: string;
  kind: Period;
  /** `null` : « Mensuel », « Annuel »… dans la langue de celui qui regarde */
  name: string | null;
  price_cents: number;
  perks: string[];
  intro_price_cents: number | null;
  intro_periods: number | null;
  link_only: boolean;
  print: boolean;
  /** avec l'option Portage : selon l'adresse, toujours posté, ou porté seulement */
  print_by: PrintBy;
  active: boolean;
};
export const OFFER_COLUMNS = "id, kind, name, price_cents, perks, intro_price_cents, intro_periods, link_only, print, print_by, active";

export type OfferError = "name" | "price" | "intro";
type Draft = { kind: Period; name: string; price: number | null; intro: { price: number | null; periods: number } | null };

/** Première erreur à montrer, ou `null` */
export function offerError(o: Draft): OfferError | null {
  if (!o.name || o.name.length > NAME_MAX) return "name";
  if (o.price === null || o.price < MIN_CENTS) return "price";
  if (!o.intro) return null;
  const p = o.intro.price;
  return p !== null && (p === 0 || p >= MIN_CENTS) && p < o.price && INTRO_PERIODS[o.kind].includes(o.intro.periods) ? null : "intro";
}

/** Prix de bienvenue = une remise Stripe. L'identifiant dit tout ce qu'elle contient : la même remise resservira à chaque achat. */
export function introCoupon(o: Pick<Offer, "id" | "kind" | "price_cents" | "intro_price_cents" | "intro_periods">) {
  if (o.intro_price_cents === null || !o.intro_periods) return null;
  const off = o.price_cents - o.intro_price_cents;
  if (off <= 0) return null;
  const months = o.intro_periods * PERIOD_MONTHS[o.kind];
  const length = o.intro_periods === 1 ? ({ duration: "once" } as const) : ({ duration: "repeating", duration_in_months: months } as const);
  return { id: `klubo_${o.id}_${off}_${o.intro_periods === 1 ? "once" : months}`, amount_off: off, currency: "eur", ...length };
}

/** Économie de l'annuel, seulement si la comparaison est évidente : une offre mensuelle et une annuelle, sans autre. */
export function yearlySaving(offers: Pick<Offer, "kind" | "price_cents">[]): number {
  const month = offers.filter((o) => o.kind === "month"), year = offers.filter((o) => o.kind === "year");
  if (month.length !== 1 || year.length !== 1) return 0;
  return Math.max(0, Math.round((1 - year[0]!.price_cents / (12 * month[0]!.price_cents)) * 100));
}

/** Durées en vente, de la plus courte à la plus longue */
export const periodsOf = (offers: Pick<Offer, "kind">[]): Period[] => PERIODS.filter((k) => offers.some((o) => o.kind === k));

/** Offres de même nom réunies, une durée après l'autre : « Premium » au mois et à l'année ne font qu'un onglet. L'ordre du média est gardé. */
export function groupOffers<T extends Pick<Offer, "kind" | "name">>(offers: T[]): { name: string | null; offers: T[] }[] {
  const groups = new Map<string, { name: string | null; offers: T[] }>();
  for (const o of offers) {
    const key = o.name?.trim().toLowerCase() ?? "";
    const g = groups.get(key) ?? { name: o.name, offers: [] };
    g.offers.push(o);
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ ...g, offers: g.offers.sort((a, b) => PERIODS.indexOf(a.kind) - PERIODS.indexOf(b.kind)) }));
}

export const euros = (locale: string, cents: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "EUR", minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
