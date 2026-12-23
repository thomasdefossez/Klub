import "server-only";
import { after } from "next/server";
import { adminClient } from "@/lib/supabase/admin";

// Activité d'un abonné (table subscriber_events). On n'enregistre que des lecteurs identifiés.
// Le parcours avant l'abonnement (article d'origine, page d'offres, paiement) voyage dans l'adresse puis dans la session
// Stripe : aucun cookie en plus, et rien n'est gardé si la personne ne s'abonne pas.
export type EventType = "paywall_view" | "article_view" | "offer_view" | "checkout_start" | "login";
export type VisitEvent = { type: EventType; page?: string | null; source?: string | null; at?: string };

const DAY = 864e5;

/** Chemin seul (« /politique/budget »), sans paramètres ni ancre : ils peuvent contenir des données personnelles. */
export function cleanPage(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.length > 2000) return null;
  return raw.split(/[?#]/)[0].replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 200);
}

/** Nom de domaine d'où vient le lecteur, jamais l'adresse complète. */
export function cleanSource(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const h = raw.trim().toLowerCase().replace(/^www\./, "");
  return h.length <= 100 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? h : null;
}

/** Heure envoyée par le navigateur (millisecondes) : acceptée seulement si elle tombe dans les dernières 24 h. */
export function cleanTime(raw: unknown, now = Date.now()): number | null {
  const n = typeof raw === "string" && /^\d{13}$/.test(raw) ? Number(raw) : NaN;
  return n <= now + 60_000 && n > now - DAY ? Math.min(n, now) : null;
}

export async function recordEvents(tenantId: string, subscriberId: string, events: VisitEvent[]) {
  try {
    for (const e of events) {
      const { error } = await adminClient().rpc("record_subscriber_event", {
        p_tenant: tenantId,
        p_subscriber: subscriberId,
        p_type: e.type,
        p_page: e.page ?? null,
        p_source: e.source ?? null,
        p_at: e.at ?? new Date().toISOString(),
      } as never);
      if (error) console.error("activity", error.code);
    }
  } catch {
    console.error("activity", "unavailable");
  }
}

/** Une fois la réponse partie : ne ralentit pas l'appel et ne peut pas le faire échouer. */
export const recordLater = (tenantId: string, subscriberId: string, e: VisitEvent) => after(() => recordEvents(tenantId, subscriberId, [e]));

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

export function journeyMetadata(fd: FormData): Record<string, string> {
  const now = Date.now();
  const m = {
    klubo_page: cleanPage(fd.get("page")) ?? "",
    klubo_source: cleanSource(fd.get("source")) ?? "",
    klubo_paywall_at: String(cleanTime(fd.get("paywallAt"), now) ?? ""),
    klubo_offer_at: String(cleanTime(fd.get("offerAt"), now) ?? ""),
    klubo_checkout_at: String(now),
  };
  return Object.fromEntries(Object.entries(m).filter(([, v]) => v !== ""));
}

export function journeyEvents(m: Record<string, string> | null | undefined): VisitEvent[] {
  const at = (k: string) => (/^\d{13}$/.test(m?.[k] ?? "") ? new Date(Number(m![k])).toISOString() : null);
  const page = cleanPage(m?.klubo_page);
  const source = cleanSource(m?.klubo_source);
  const [paywall, offer, checkout] = [at("klubo_paywall_at"), at("klubo_offer_at"), at("klubo_checkout_at")];
  return [
    ...(paywall && page ? [{ type: "paywall_view" as const, page, source, at: paywall }] : []),
    ...(offer ? [{ type: "offer_view" as const, at: offer }] : []),
    ...(checkout ? [{ type: "checkout_start" as const, at: checkout }] : []),
  ];
}

/** Passage quotidien : la navigation de plus de 12 mois est effacée. */
export async function purgeActivity() {
  const { error } = await adminClient().rpc("purge_subscriber_events" as never);
  if (error) console.error("activity purge", error.code);
}
