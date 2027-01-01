import { parsePriceCents } from "./validation.ts";

// Don ponctuel : règles partagées par le réglage du média, la page publique et le paiement. Sans dépendance serveur.
export const DONATION_MIN = 100;
export const DONATION_MAX = 100_000;
export const PURPOSE_MAX = 300;
export type DonationSettings = { enabled: boolean; purpose: string | null; amounts: number[] };
export const DONATION_COLUMNS = "enabled, purpose, amounts";
export const DONATION_DEFAULT: DonationSettings = { enabled: false, purpose: null, amounts: [500, 1000, 2000] };

/** « 15 » ou « 7,50 » en centimes, entre 1 € et 1 000 €, sinon `null` */
export function parseDonation(raw: unknown): number | null {
  const cents = parsePriceCents(raw);
  return cents !== null && cents >= DONATION_MIN && cents <= DONATION_MAX ? cents : null;
}

/** Réglages saisis par le média, ou la première erreur à montrer. Montants rangés du plus petit au plus grand. */
export function donationSettings(o: { enabled: boolean; purpose: string; amounts: unknown[] }): DonationSettings | "purpose" | "amounts" {
  const amounts = o.amounts.map(parseDonation).filter((c) => c !== null).sort((a, b) => a - b);
  if (amounts.length !== 3 || new Set(amounts).size !== 3) return "amounts";
  if (o.purpose.length > PURPOSE_MAX || (o.enabled && !o.purpose)) return "purpose";
  return { enabled: o.enabled, purpose: o.purpose || null, amounts };
}
