// Grille Klubo : ce qu'un client paie par abonné actif et par mois. Réglable dans l'espace éditeur (table klubo_pricing).
export type Pricing = { free: number; r10k: number; r50k: number; above: number };
export type Tier = { upTo: number | null; rate: number };

export const tiers = (p: Pricing): Tier[] => [
  { upTo: 10000, rate: p.r10k },
  { upTo: 50000, rate: p.r50k },
  { upTo: null, rate: p.above },
];

export function costLines(active: number, p: Pricing): Array<{ quantity: number; rate: number; amount: number }> {
  let prev = p.free;
  const lines = [];
  for (const t of tiers(p)) {
    const cap = t.upTo ?? Infinity;
    const quantity = Math.max(0, Math.min(active, cap) - prev);
    if (quantity > 0) lines.push({ quantity, rate: t.rate, amount: quantity * t.rate });
    prev = cap;
  }
  return lines;
}

export const monthlyCost = (active: number, p: Pricing) =>
  Math.round(costLines(active, p).reduce((sum, l) => sum + l.amount, 0) * 100) / 100;
