import { parseCompanyIds } from "./company-ids.ts";

// Reçu fiscal d'un don : règles partagées, sans dépendance serveur.
export const RECEIPT_MODES = ["none", "partner", "own"] as const;
export type ReceiptMode = (typeof RECEIPT_MODES)[number];
export type ReceiptSettings = { receipt: ReceiptMode; partner_name: string | null; partner_url: string | null };
export const CATEGORIES = ["oig", "rup", "other"] as const;
export type Category = (typeof CATEGORIES)[number];
export type Issuer = { legal_name: string; identifier: string; address: string; postcode: string; city: string; object: string; category: Category; category_detail: string | null; signer_name: string; signer_role: string };
export const ISSUER_COLUMNS = "legal_name, identifier, address, postcode, city, object, category, category_detail, signer_name, signer_role";
export const SIGNATURE_MAX = 200_000; // octets

/** Lien de collecte chez l'organisme habilité : https, sans identifiants. */
export function parsePartner(name: string, url: string): { partner_name: string; partner_url: string } | null {
  if (!name || name.length > 80) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".") || u.href.length > 300) return null;
    return { partner_name: name, partner_url: u.href };
  } catch {
    return null;
  }
}

export type IssuerField = Exclude<keyof Issuer, "category">;
/** Ce que le média a saisi, ou le premier champ à corriger. */
export function parseIssuer(get: (k: keyof Issuer) => string): Issuer | IssuerField {
  const size = (k: IssuerField, min: number, max: number) => get(k).length >= min && get(k).length <= max;
  const raw = get("identifier").replace(/[\s.\u00a0-]/g, "").toUpperCase();
  const siren = /^\d+$/.test(raw) ? parseCompanyIds(raw, "", "siren") : null;
  const identifier = siren ? ("ok" in siren ? siren.ok.siren : "") : /^W[0-9A-Z]{9}$/.test(raw) ? raw : "";
  const category = CATEGORIES.find((c) => c === get("category")) ?? "oig";
  if (!size("legal_name", 2, 150)) return "legal_name";
  if (!identifier) return "identifier";
  if (!size("address", 3, 150)) return "address";
  if (!/^\d{5}$/.test(get("postcode"))) return "postcode";
  if (!size("city", 1, 100)) return "city";
  if (!size("object", 5, 300)) return "object";
  if (category !== "oig" && !size("category_detail", 3, 200)) return "category_detail";
  if (!size("signer_name", 2, 100)) return "signer_name";
  if (!size("signer_role", 2, 100)) return "signer_role";
  return {
    legal_name: get("legal_name"), identifier, address: get("address"), postcode: get("postcode"), city: get("city"), object: get("object"),
    category, category_detail: category === "oig" ? null : get("category_detail"), signer_name: get("signer_name"), signer_role: get("signer_role"),
  };
}

/** Image de signature en data URL, d'après ses premiers octets et non son nom. */
export function signatureUrl(bytes: Uint8Array): string | null {
  if (!bytes.length || bytes.length > SIGNATURE_MAX) return null;
  const starts = (...b: number[]) => b.every((v, i) => bytes[i] === v);
  const type = starts(0x89, 0x50, 0x4e, 0x47) ? "png" : starts(0xff, 0xd8, 0xff) ? "jpeg" : null;
  return type && `data:image/${type};base64,${Buffer.from(bytes).toString("base64")}`;
}

/** « 2027-0001 » : une suite par année. */
export const receiptNumber = (r: { year: number; seq: number }) => `${r.year}-${String(r.seq).padStart(4, "0")}`;

type Address = { line1?: string | null; line2?: string | null; postal_code?: string | null; city?: string | null; state?: string | null; country?: string | null } | null | undefined;
/** Nom et adresse donnés à Stripe, ou null s'il en manque : un reçu incomplet ne vaut rien. */
export function donorOf(name: string | null | undefined, a: Address): { name: string; address: string } | null {
  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const n = clean(name);
  if (!n || !clean(a?.line1) || !clean(a?.city)) return null;
  const abroad = a!.country && a!.country !== "FR" ? new Intl.DisplayNames(["fr"], { type: "region" }).of(a!.country) : "";
  return { name: n, address: [clean(a!.line1), clean(a!.line2), `${clean(a!.postal_code)} ${clean(a!.city)}`.trim(), abroad].filter(Boolean).join("\n") };
}

const UNITS = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf"];
const TENS = ["", "", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];
function words(n: number): string {
  if (n < 20) return UNITS[n]!;
  if (n < 100) {
    const t = Math.floor(n / 10);
    const u = n - t * 10 + (t === 7 || t === 9 ? 10 : 0);
    if (!u) return t === 8 ? "quatre-vingts" : TENS[t]!;
    return `${TENS[t]}${(u === 1 || u === 11) && t < 8 ? "-et-" : "-"}${UNITS[u]}`;
  }
  if (n < 1000) {
    const h = Math.floor(n / 100);
    const r = n % 100;
    return `${h > 1 ? `${UNITS[h]}-` : ""}cent${h > 1 && !r ? "s" : ""}${r ? `-${words(r)}` : ""}`;
  }
  const k = Math.floor(n / 1000);
  const r = n % 1000;
  return `${k > 1 ? `${words(k)}-` : ""}mille${r ? `-${words(r)}` : ""}`;
}
/** Montant en toutes lettres, en français. Un don va jusqu'à 1 000 €. */
export function amountInWords(cents: number): string {
  const e = Math.floor(cents / 100);
  const c = cents % 100;
  const part = (n: number, unit: string) => `${words(n)} ${unit}${n > 1 ? "s" : ""}`;
  return [e || !c ? part(e, "euro") : "", c ? part(c, "centime") : ""].filter(Boolean).join(" et ");
}
