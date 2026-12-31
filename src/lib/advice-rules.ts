// Conseil du lundi : quelle action proposer, et ce qu'elle peut rapporter. Sans dépendance serveur (testé par npm test).
export const ADVICE_KINDS = ["reminders", "unpaid", "cards", "leaving", "quiet"] as const;
export type AdviceKind = (typeof ADVICE_KINDS)[number];

/** Une ligne d'advice_facts (migration 73) */
export type Fact = { kind: AdviceKind | "renewal"; id: string; cents: number; stripe?: string; card?: string; due?: string };
export type Advice = { kind: AdviceKind; amountCents: number; ids: string[] };
export type Expiry = { month: number; year: number };

/** Le même abonné ne revient pas pour la même raison avant ce délai. */
export const REPEAT_WEEKS = 4;

/** Lundi de la semaine d'un jour « AAAA-MM-JJ ». */
export function mondayOf(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
export function weeksBefore(monday: string, n: number): string {
  const d = new Date(`${monday}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 7 * n);
  return d.toISOString().slice(0, 10);
}

/** « MM/AAAA » (Stancer) */
export function parseExpiry(s: string | undefined): Expiry | null {
  const m = /^(\d{2})\/(\d{4})$/.exec(s ?? "");
  return m ? { month: Number(m[1]), year: Number(m[2]) } : null;
}
/** Une carte vaut jusqu'à la fin du mois imprimé dessus. */
export const expiresBefore = (e: Expiry, due: string) => `${e.year}-${String(e.month).padStart(2, "0")}` < due.slice(0, 7);

/**
 * Une seule action : celle qui met le plus d'argent en jeu, parmi les abonnés pas encore signalés pour la même raison.
 * `null` quand il n'y a rien de neuf : aucun e-mail ne part.
 */
export function chooseAdvice(facts: Fact[], stripeCards: ReadonlyMap<string, Expiry>, recent: { kind: string; subscriber_ids: string[] }[]): Advice | null {
  const seen = new Set(recent.flatMap((r) => r.subscriber_ids.map((id) => `${r.kind}:${id}`)));
  const found = new Map<AdviceKind, Advice>();
  for (const f of facts) {
    let kind = f.kind;
    if (kind === "renewal") {
      const card = (f.stripe && stripeCards.get(f.stripe)) || parseExpiry(f.card);
      if (!card || !f.due || !expiresBefore(card, f.due)) continue;
      kind = "cards";
    }
    if (!(f.cents > 0) || seen.has(`${kind}:${f.id}`)) continue;
    const a = found.get(kind) ?? { kind, amountCents: 0, ids: [] };
    a.amountCents += f.cents;
    a.ids.push(f.id);
    found.set(kind, a);
  }
  // À égalité, l'ordre de ADVICE_KINDS : le plus sûr d'abord
  return ADVICE_KINDS.reduce<Advice | null>((best, k) => {
    const a = found.get(k);
    return a && (!best || a.amountCents > best.amountCents) ? a : best;
  }, null);
}
