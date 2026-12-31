import { PERIOD_MONTHS, type Period } from "./offers.ts";
import { addMonths } from "./reader-demo.ts";
import type { ReaderSub } from "@/lib/reader-account";

// Retenir un abonné qui résilie : règles partagées par l'espace abonné, les actions, les réglages et la visite « Voir comme un lecteur ».
// La question est facultative et vient APRÈS le bouton de résiliation : la loi veut une résiliation directe (code de la consommation, L. 215-1-1 et D. 215-1 à 3).

export const REASONS = ["price", "time", "content", "other"] as const;
export type Reason = (typeof REASONS)[number];
export const isReason = (x: unknown): x is Reason => REASONS.includes(x as Reason);
export const GESTURES = ["none", "pause", "month", "cheaper"] as const;
export type Gesture = (typeof GESTURES)[number];
export const isGesture = (x: unknown): x is Gesture => GESTURES.includes(x as Gesture);
/** Durées de pause proposées, en mois */
export const PAUSE_MONTHS = [1, 2, 3] as const;

export type RetentionSettings = { enabled: boolean; on_price: Gesture; on_time: Gesture; on_content: Gesture; on_other: Gesture; offer_id: string | null };
export const RETENTION_COLUMNS = "enabled, on_price, on_time, on_content, on_other, offer_id";
export const RETENTION_DEFAULT: RetentionSettings = { enabled: false, on_price: "cheaper", on_time: "pause", on_content: "month", on_other: "none", offer_id: null };

export type CheaperOffer = { id: string; kind: Period; name: string | null; price_cents: number; print: boolean; stripe_price_id: string | null; stripe_price_cents: number | null };
export const CHEAPER_COLUMNS = "id, kind, name, price_cents, print, stripe_price_id, stripe_price_cents";

/** Ce qu'on montre au lecteur. Dates en secondes. */
export type Stay =
  | { kind: "month"; next: number }
  | { kind: "pause"; from: number; choices: { months: number; until: number }[] }
  | { kind: "cheaper"; offer: CheaperOffer; on: number; losesPaper: boolean };

export const plusMonths = (s: number, n: number) => Math.floor(addMonths(new Date(s * 1000), n).getTime() / 1000);
const perMonth = (cents: number, period: Period) => cents / PERIOD_MONTHS[period];

type Input = {
  settings: RetentionSettings;
  reason: Reason;
  sub: ReaderSub;
  /** L'offre choisie par le média, si elle est toujours en vente */
  offer: CheaperOffer | null;
  /** L'abonné reçoit-il le papier aujourd'hui ? */
  paper: boolean;
  /** Gestes déjà reçus depuis un an */
  used: string[];
  now: number;
};

/** Le geste prévu pour cette raison, ou `null` s'il ne peut pas s'appliquer à cet abonnement. */
export function stayFor({ settings, reason, sub, offer, paper, used, now }: Input): Stay | null {
  if (!settings.enabled || !sub.stayable || !sub.until || sub.until <= now) return null;
  const gesture = settings[`on_${reason}`];
  if (gesture === "cheaper") {
    if (!offer || offer.id === sub.offerId || !sub.interval || sub.amountCents === null || sub.currency !== "eur") return null;
    if (offer.print && !paper) return null; // il faudrait une adresse
    if (perMonth(offer.price_cents, offer.kind) >= perMonth(sub.amountCents, sub.interval)) return null;
    return { kind: "cheaper", offer, on: sub.until, losesPaper: paper && !offer.print };
  }
  // PayPal prélève à ses dates : ni report ni pause sûrs. Le reste ne se donne qu'une fois par an.
  if (gesture === "none" || sub.provider === "paypal" || used.includes(gesture)) return null;
  const from = sub.until;
  return gesture === "month" ? { kind: "month", next: plusMonths(from, 1) } : { kind: "pause", from, choices: PAUSE_MONTHS.map((months) => ({ months, until: plusMonths(from, months) })) };
}
