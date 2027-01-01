// Pass commun : exemples montrés au média avant son accord. Le vrai calcul est en base (pass_month, migration 75) ; même règle ici.
/** Klubo vend le pass à ce taux, réservé à la presse reconnue (pass_vat_bps, migration 81). */
export const PASS_VAT_BPS = 210;
export type PassTerms = { price_cents: number; commission_bps: number; equal_percent: number };
export type PassState = "invited" | "accepted" | "changed" | "declined" | "left";

/** Part d'un média sur le prix d'un lecteur, TTC. `mine` sur `total` : jours de lecture. Rien lu : à égalité. */
export function passShare(p: PassTerms, members: number, mine: number, total: number) {
  return Math.round((p.price_cents * (total ? p.equal_percent / members + ((100 - p.equal_percent) * mine) / total : 100 / members)) / 100);
}

/** Ce qu'il reste au média, hors taxes : sa part, moins la TVA du pass, moins la commission de Klubo sur le hors taxes. */
export function passDue(gross: number, commissionBps: number) {
  const net = Math.round((gross * 10_000) / (10_000 + PASS_VAT_BPS));
  return net - Math.round((net * commissionBps) / 10_000);
}

/** Trois lecteurs types : ne lit que ce média, lit tous les médias autant, ne lit que les autres. */
export function passExamples(p: PassTerms, members: number) {
  const due = (mine: number, total: number) => passDue(passShare(p, members, mine, total), p.commission_bps);
  return { onlyMe: due(1, 1), everyone: due(1, members), onlyOthers: due(0, 1) };
}
