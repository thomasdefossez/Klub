// Règles des licences institutions, sans accès à la base (testées dans tests/institutions.test.mjs).

/** Licence d'un abonné de type « organisation ». Son nom et son statut sont ceux de l'abonné. */
export type Institution = { subscriber_id: string; domains: string[]; seats: number | null; ends_on: string; readers: number; reads_30: number };
export type InstitutionState = "ended" | "soon" | "full" | "active";

/** Une licence se prolonge dans ses 60 derniers jours (même règle en base, institution_extend). */
export const RENEW_DAYS = 60;

export const daysLeft = (endsOn: string, today: string) => Math.round((Date.parse(endsOn) - Date.parse(today)) / 864e5);

/** Ce qui demande une action au média passe avant le reste. */
export function institutionState(i: Pick<Institution, "ends_on" | "seats" | "readers">, today: string): InstitutionState {
  const left = daysLeft(i.ends_on, today);
  if (left < 0) return "ended";
  if (i.seats !== null && i.readers >= i.seats) return "full";
  return left <= RENEW_DAYS ? "soon" : "active";
}

const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

/** « @univ-lyon.fr, prenom@etu.univ-lyon.fr » donne ["univ-lyon.fr", "etu.univ-lyon.fr"] ; null si un morceau n'est pas une fin d'e-mail. */
export function parseDomains(raw: string): string[] | null {
  const parts = raw.toLowerCase().split(/[\s,;]+/).filter(Boolean).map((p) => p.slice(p.lastIndexOf("@") + 1));
  const list = [...new Set(parts)];
  return list.length > 0 && list.length <= 20 && list.every((d) => d.length <= 120 && DOMAIN.test(d)) ? list : null;
}
