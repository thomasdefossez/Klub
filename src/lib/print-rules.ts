// Règles de l'abonné papier, sans base ni réseau (testées dans tests/print.test.mjs). Dates : AAAA-MM-JJ, heure de Paris.
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** Vacances : à partir d'aujourd'hui, six mois au plus. Une suspension déjà commencée peut être prolongée. */
export function validPause(from: string, until: string, today: string, current: string | null = null) {
  return (from >= today || from === current) && until >= from && until >= today && until <= addDays(today, 183);
}

export type Copy = { id: string; title: string; ship_on: string; returned_at: string | null; reported_at: string | null; resent: boolean | null; /** déposé par un porteur, pas posté */ carried: boolean };
export type CopyState = "planned" | "onway" | "canReport" | "sent" | "returned" | "reported" | "resent" | "closed";

/** Non reçu : dès le jour même pour un exemplaire porté, après 7 jours par la poste, et jusqu'à 60 jours, une fois. Même règle que mailing_report en base. */
export function copyState(c: Copy, today: string): CopyState {
  if (c.returned_at) return "returned";
  if (c.reported_at) return c.resent === null ? "reported" : c.resent ? "resent" : "closed";
  if (c.ship_on > today) return "planned";
  if (!c.carried && today < addDays(c.ship_on, 7)) return "onway";
  return today <= addDays(c.ship_on, 60) ? "canReport" : "sent";
}

export type SentState = "planned" | "sent" | "returned" | "missed" | "reported" | "resent" | "closed";

/** Le même exemplaire vu par le média, sur la fiche de l'abonné : ce qui reste à traiter passe avant ce qui est réglé. */
export function sentState(c: Pick<Copy, "ship_on" | "returned_at" | "reported_at" | "resent"> & { missed_at: string | null }, today: string): SentState {
  if (c.returned_at) return "returned";
  if (c.reported_at && c.resent === null) return "reported";
  if (c.resent) return "resent";
  if (c.missed_at) return "missed";
  if (c.reported_at) return "closed";
  return c.ship_on > today ? "planned" : "sent";
}
