// Règles Stancer sans base ni réseau (testées dans tests/stancer.test.mjs).
// Champs relevés dans les bibliothèques officielles (https://gitlab.com/wearestancer/library), API v2.
import { createHmac, timingSafeEqual } from "node:crypto";

/** Page de paiement où le lecteur saisit sa carte */
export type StancerIntent = {
  id: string;
  /** require_payment_method, require_authentication, require_authorization, authorized, processing, captured, canceled, unpaid */
  status: string;
  capture?: boolean;
  payment?: string | { id: string } | null;
  card?: string | { id: string } | null;
  url?: string | null;
  created_at?: number | string;
};
/** Mouvement d'argent */
export type StancerPayment = {
  id: string;
  /** authorized, to_capture, capture_sent, captured, disputed, refused, failed, expired, canceled… */
  status: string | null;
  card?: string | { id: string } | null;
  date_paym?: number | string | null;
};
export type StancerCard = { id: string; brand?: string | null; last4?: string | null; exp_month?: number | null; exp_year?: number | null; deleted?: boolean };

/** Plus petit montant accepté par Stancer */
export const STANCER_MIN = 50;
/** Une carte s'enregistre par une autorisation du plus petit montant, jamais encaissée. */
export const VERIFY_CENTS = STANCER_MIN;
/** Une offre qu'on peut vendre : rien, ou au moins 0,50 €, à chaque échéance */
export const sellable = (o: { price_cents: number; intro_price_cents: number | null }) => o.price_cents >= STANCER_MIN && (!o.intro_price_cents || o.intro_price_cents >= STANCER_MIN);

export const ref = (x: string | { id: string } | null | undefined): string | null => (typeof x === "string" ? x : (x?.id ?? null));

/** Résultat définitif d'un paiement demandé par Klubo, ou `null` s'il est encore en route. */
export function paymentOutcome(status: string | null | undefined): "paid" | "failed" | null {
  if (status === "to_capture" || status === "capture_sent" || status === "captured" || status === "disputed") return "paid"; // contesté : payé d'abord, repris ensuite
  return status === "refused" || status === "failed" || status === "expired" || status === "canceled" ? "failed" : null;
}

/** Résultat d'une page de paiement. Une carte refusée ne la ferme pas : le lecteur peut en essayer une autre. */
export function intentOutcome(i: Pick<StancerIntent, "status">, verifyOnly: boolean): "paid" | "failed" | null {
  if (i.status === "captured" || i.status === "processing" || (verifyOnly && i.status === "authorized")) return "paid";
  return i.status === "canceled" || i.status === "unpaid" ? "failed" : null;
}
/** Le lecteur est revenu sans avoir payé */
export const unfinished = (i: Pick<StancerIntent, "status">) => i.status.startsWith("require_");

/** Date donnée par Stancer : secondes, ou texte ISO selon les réponses. Illisible ou absente : maintenant. */
export function dateOf(d: number | string | null | undefined, now = new Date()): string {
  const n = Number(d);
  const at = !d ? now : new Date(Number.isFinite(n) ? n * 1000 : d);
  return (Number.isNaN(at.getTime()) ? now : at).toISOString();
}

/** Remboursé en entier par le média ? Un remboursement en partie, ou qui a échoué, ne change rien. */
export function fullyRefunded(amountCents: number, refunds: { amount: number; status?: string | null }[]): boolean {
  const back = refunds.filter((r) => !["not_honored", "payment_canceled", "failed", "awaiting_approval"].includes(r.status ?? "")).reduce((n, r) => n + r.amount, 0);
  return amountCents > 0 && back >= amountCents;
}

/** Ce qu'on garde de la carte : de quoi la reconnaître, jamais le numéro. */
export const cardOf = (c: StancerCard) => ({
  card: c.id,
  label: c.brand ?? null,
  last4: c.last4 ?? null,
  expires: c.exp_month && c.exp_year ? `${String(c.exp_month).padStart(2, "0")}/${c.exp_year}` : null,
});
/** Une carte reste valable jusqu'au dernier jour du mois inscrit */
export const cardExpired = (c: StancerCard, now: Date) => !!c.exp_month && !!c.exp_year && Date.UTC(c.exp_year, c.exp_month, 1) <= now.getTime();

/** Page de paiement de Stancer, dans la langue du lecteur : seule adresse vers laquelle on l'envoie. */
export function payUrl(url: string | null | undefined, lang: string): string | null {
  try {
    const u = new URL(url ?? "");
    if (u.protocol !== "https:" || u.hostname !== "payment.stancer.com") return null;
    u.searchParams.set("lang", lang);
    return u.href;
  } catch {
    return null;
  }
}

/** Clé privée collée par le média. `public` : c'est l'autre clé ; `mode` : clé de test au lieu de la vraie, ou l'inverse. */
export function readKey(raw: unknown, live: boolean): { key: string } | { error: "format" | "public" | "mode" } {
  const k = typeof raw === "string" ? raw.trim() : "";
  const m = /^([ps])(test|prod)_[A-Za-z0-9]{10,100}$/.exec(k);
  if (!m) return { error: "format" };
  if (m[1] === "p") return { error: "public" };
  return (m[2] === "prod") === live ? { key: k } : { error: "mode" };
}

const TOLERANCE = 300; // secondes
/** Signature d'un appel de Stancer : « t=<date>,v1=<HMAC SHA-256 de date.corps> », secret en hexadécimal. */
export function validSignature(header: string | null, raw: string, secret: string, now = Date.now()): boolean {
  const parts = new Map((header ?? "").split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const t = parts.get("t") ?? "", got = parts.get("v1") ?? "";
  if (!/^([0-9a-f]{2}){16,}$/i.test(secret) || !/^\d{1,12}(\.\d+)?$/.test(t) || !/^[0-9a-f]{64}$/i.test(got) || Math.abs(now / 1000 - Number(t)) > TOLERANCE) return false;
  const want = createHmac("sha256", Buffer.from(secret, "hex")).update(`${t}.${raw}`).digest();
  return timingSafeEqual(want, Buffer.from(got, "hex"));
}

const pick = (s: string, min: number, max: number) => (s.length >= min ? s.slice(0, max) : undefined);
/** Fiche client. Stancer refuse un e-mail de plus de 64 caractères : la fiche n'est alors pas créée, le paiement s'en passe. */
export function customerBody(p: { id: string; name: string; email: string }) {
  return p.email.length < 5 || p.email.length > 64 ? null : { email: p.email, name: pick(p.name.trim(), 3, 64), external_id: p.id };
}
/** Libellé d'un paiement : 3 à 64 caractères */
export const label = (s: string) => pick(s.trim(), 3, 64) ?? "Klubo";
