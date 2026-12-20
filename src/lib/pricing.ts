// Grille Klubo (stockée côté serveur, ACC-07). À déplacer en base quand l'admin Klubo existera.
export const FREE_SUBSCRIBERS = 1000;
export const TIERS: Array<{ upTo: number | null; rate: number }> = [
  { upTo: 10000, rate: 0.1 },
  { upTo: 50000, rate: 0.06 },
  { upTo: null, rate: 0.03 },
];

export function monthlyCost(active: number): number {
  let prev = FREE_SUBSCRIBERS;
  let total = 0;
  for (const t of TIERS) {
    const cap = t.upTo ?? Infinity;
    const q = Math.max(0, Math.min(active, cap) - prev);
    total += q * t.rate;
    prev = cap;
  }
  return Math.round(total * 100) / 100;
}
