import "server-only";
import { after } from "next/server";
import { cleanSource, readAgent, type Device } from "@/lib/origin";
import { adminClient } from "@/lib/supabase/admin";

// Activité d'un abonné (table subscriber_events). On n'enregistre que des lecteurs identifiés, et leur navigation (pages, origine,
// appareil, clics) seulement s'ils l'ont acceptée dans le bandeau cookies du média : paywall.js n'envoie rien sans cet accord.
// Le parcours avant l'abonnement (article d'origine, page d'offres, paiement) voyage dans l'adresse puis dans la session
// Stripe : aucun cookie en plus, et rien n'est gardé si la personne ne s'abonne pas.
export type EventType = "paywall_view" | "paywall_click" | "article_view" | "offer_view" | "checkout_start" | "login";
export type VisitEvent = { type: EventType; page?: string | null; source?: string | null; at?: string; device?: Device | null; browser?: string | null };

const DAY = 864e5;

/** Chemin seul (« /politique/budget »), sans paramètres ni ancre : ils peuvent contenir des données personnelles. */
export function cleanPage(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.length > 2000) return null;
  return raw.split(/[?#]/)[0].replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 200);
}

/** Heure envoyée par le navigateur (millisecondes) : acceptée seulement si elle tombe dans les dernières 24 h. */
export function cleanTime(raw: unknown, now = Date.now()): number | null {
  const n = typeof raw === "string" && /^\d{13}$/.test(raw) ? Number(raw) : NaN;
  return n <= now + 60_000 && n > now - DAY ? Math.min(n, now) : null;
}

async function recordEvents(tenantId: string, subscriberId: string, events: VisitEvent[]) {
  try {
    for (const e of events) {
      const { error } = await adminClient().rpc("record_subscriber_event", {
        p_tenant: tenantId,
        p_subscriber: subscriberId,
        p_type: e.type,
        p_page: e.page ?? null,
        p_source: e.source ?? null,
        p_at: e.at ?? new Date().toISOString(),
        p_device: e.device ?? null,
        p_browser: e.browser ?? null,
      } as never);
      if (error) console.error("activity", error.code);
    }
  } catch {
    console.error("activity", "unavailable");
  }
}

/** Une fois la réponse partie : ne ralentit pas l'appel et ne peut pas le faire échouer. */
export const recordLater = (tenantId: string, subscriberId: string, e: VisitEvent) => after(() => recordEvents(tenantId, subscriberId, [e]));

/** Dernier choix du lecteur sur le suivi de sa navigation. Faux si le choix n'a pas pu être noté : on n'enregistre alors rien. */
export async function setTracking(tenantId: string, subscriberId: string, on: boolean): Promise<boolean> {
  const { error } = await adminClient().rpc("set_subscriber_tracking", { p_tenant: tenantId, p_subscriber: subscriberId, p_on: on } as never);
  if (error) console.error("tracking", error.code);
  return !error;
}

// Parcours d'abonnement : adresse de la page d'offres (?kp=&kr=&kt=) -> formulaire -> métadonnées Stripe -> événements.
export type Journey = { page: string; source: string; paywallAt: string; offerAt: string };

export function journeyFromQuery(q: Record<string, string | string[] | undefined>): Journey {
  return {
    page: cleanPage(q.kp) ?? "",
    source: cleanSource(q.kr) ?? "",
    paywallAt: String(cleanTime(q.kt) ?? ""),
    offerAt: String(Date.now()),
  };
}

export function journeyMetadata(fd: FormData, userAgent: string | null): Record<string, string> {
  const now = Date.now();
  // Sans article d'origine, le lecteur n'a pas accepté le suivi : ni origine, ni appareil
  const page = cleanPage(fd.get("page"));
  const agent = readAgent(page ? userAgent : null);
  const m = {
    klubo_page: page ?? "",
    klubo_source: (page && (cleanSource(fd.get("source")) ?? agent.app)) ?? "",
    klubo_device: agent.device ?? "",
    klubo_browser: agent.browser ?? "",
    klubo_paywall_at: String(cleanTime(fd.get("paywallAt"), now) ?? ""),
    klubo_offer_at: String(cleanTime(fd.get("offerAt"), now) ?? ""),
    klubo_checkout_at: String(now),
  };
  return Object.fromEntries(Object.entries(m).filter(([, v]) => v !== ""));
}

function journeyEvents(m: Record<string, string> | null | undefined): VisitEvent[] {
  const at = (k: string) => (/^\d{13}$/.test(m?.[k] ?? "") ? new Date(Number(m![k])).toISOString() : null);
  const page = cleanPage(m?.klubo_page);
  const source = cleanSource(m?.klubo_source);
  const device = (["mobile", "tablet", "desktop"] as const).find((d) => d === m?.klubo_device) ?? null;
  const seen = { page, source, device, browser: m?.klubo_browser?.slice(0, 30) || null };
  const [paywall, offer, checkout] = [at("klubo_paywall_at"), at("klubo_offer_at"), at("klubo_checkout_at")];
  return [
    ...(paywall && page ? [{ type: "paywall_view" as const, ...seen, at: paywall }] : []),
    // Arrivé sur les offres depuis un article : il a cliqué sur « S'abonner » dans le paywall
    ...(paywall && page && offer ? [{ type: "paywall_click" as const, ...seen, at: offer }] : []),
    ...(offer ? [{ type: "offer_view" as const, at: offer }] : []),
    ...(checkout ? [{ type: "checkout_start" as const, at: checkout }] : []),
  ];
}

/** Parcours d'un nouvel abonné. Un article d'origine n'est transmis qu'avec l'accord du lecteur : l'accord est noté aussi. */
export async function recordJourney(tenantId: string, subscriberId: string, m: Record<string, string> | null | undefined) {
  if (cleanPage(m?.klubo_page)) await setTracking(tenantId, subscriberId, true).catch(() => false);
  await recordEvents(tenantId, subscriberId, journeyEvents(m));
}

/** Passage quotidien : la navigation de plus de 12 mois est effacée. */
export async function purgeActivity() {
  const { error } = await adminClient().rpc("purge_subscriber_events" as never);
  if (error) console.error("activity purge", error.code);
}
