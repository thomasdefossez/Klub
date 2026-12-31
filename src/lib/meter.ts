import { createHash } from "node:crypto";
import type { PaywallSettings } from "./paywall-settings.ts";

// Qui peut lire sans abonnement ? Une seule règle, pour le script du navigateur et pour le serveur du média.
// Le visiteur porte lui-même son compteur (cookie signé) : mois, empreintes des articles déjà ouverts, e-mail laissé ou non.
export type Visitor = { t: string; m: string; p: string[]; n?: 1; /** articles reçus d'un abonné : empreinte, dernier jour (numéro du jour depuis 1970) */ g?: [string, number][] };
export type Rules = Pick<PaywallSettings, "mode" | "free_articles" | "open_social" | "open_search">;
export type Decision = { access: boolean; reason: "gift" | "social" | "search" | "free" | "email" | "limit" | "strict" | "page_missing"; visitor?: Visitor };

const SOCIAL = ["facebook.com", "instagram.com", "threads.net", "threads.com", "t.co", "twitter.com", "x.com", "linkedin.com", "lnkd.in", "bsky.app", "youtube.com", "tiktok.com", "pinterest.com", "pinterest.fr", "reddit.com", "snapchat.com", "whatsapp.com", "com.facebook.katana", "com.linkedin.android", "com.twitter.android", "com.instagram.android"];
const SEARCH = ["bing.com", "duckduckgo.com", "qwant.com", "ecosia.org", "search.yahoo.com", "startpage.com", "search.brave.com", "news.google.com", "com.google.android.googlequicksearchbox"];

function host(ref: unknown): string {
  if (typeof ref !== "string" || !ref || ref.length > 2000) return "";
  const u = ref.includes("://") ? ref : `https://${ref}`;
  return URL.canParse(u) ? new URL(u).hostname.toLowerCase() : "";
}
const among = (h: string, list: string[]) => list.some((d) => h === d || h.endsWith(`.${d}`));
export function origin(ref: unknown): "social" | "search" | null {
  const h = host(ref);
  if (!h) return null;
  if (among(h, SOCIAL)) return "social";
  return among(h, SEARCH) || /^(www\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(h) ? "search" : null;
}

/** Empreinte de l'article : adresse sans les paramètres de suivi, qui le feraient compter deux fois. */
export function articleKey(page: unknown): string | null {
  if (typeof page !== "string" || !page.startsWith("/") || page.length > 2000 || !URL.canParse(page, "https://x.fr")) return null;
  const u = new URL(page, "https://x.fr");
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|at_|mc_|fbclid$|gclid$|msclkid$|igshid$|xtor$|ref$)/i.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  return createHash("sha256").update((u.pathname.replace(/\/+$/, "") || "/") + u.search).digest("base64url").slice(0, 8);
}

export const monthOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit" }).format(d).slice(0, 7);

const dayOf = (d: Date) => Math.floor(d.getTime() / 86400_000);
/** Articles reçus au plus dans un cookie : les plus anciens laissent la place. */
const GIFTS_KEPT = 10;

/** L'ami a ouvert un article offert par un abonné : il peut le relire pendant `days` jours, quel que soit le mode du paywall. */
export function withGift(tenantId: string, known: Visitor | null, key: string, days: number, now = new Date()): Visitor {
  const v: Visitor = known?.t === tenantId ? known : { t: tenantId, m: monthOf(now), p: [] };
  const others = (v.g ?? []).filter(([k, until]) => k !== key && until >= dayOf(now));
  return { ...v, n: 1, g: [...others, [key, dayOf(now) + days] as [string, number]].slice(-GIFTS_KEPT) };
}

export function decide(tenantId: string, rules: Rules, known: Visitor | null, visit: { page?: unknown; ref?: unknown }, now = new Date()): Decision {
  const mine = known?.t === tenantId ? known : null;
  const key = articleKey(visit.page);
  if (key && mine?.g?.some(([k, until]) => k === key && until >= dayOf(now))) return { access: true, reason: "gift" };
  const from = origin(visit.ref);
  if (from === "social" && rules.open_social) return { access: true, reason: "social" };
  if (from === "search" && rules.open_search) return { access: true, reason: "search" };
  if (rules.mode === "strict") return { access: false, reason: "strict" };

  const m = monthOf(now);
  if (rules.mode === "newsletter" && !mine?.n) return { access: false, reason: "email" };
  if (!key) return { access: false, reason: "page_missing" };
  const read = mine?.m === m ? mine.p : [];
  // Un article déjà ouvert ce mois-ci se relit sans être recompté.
  if (read.includes(key)) return { access: read.indexOf(key) < rules.free_articles, reason: read.indexOf(key) < rules.free_articles ? "free" : "limit" };
  if (read.length >= rules.free_articles) return { access: false, reason: "limit" };
  return { access: true, reason: "free", visitor: { t: tenantId, m, p: [...read, key], ...(mine?.n && { n: 1 as const }), ...(mine?.g && { g: mine.g }) } };
}
