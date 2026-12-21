// Calculs du tableau de bord (purs, testables). Les périodes « ce mois-ci » sont comparées
// à la même période du mois précédent (du 1er au même jour), pour comparer ce qui est comparable.
export type SubRow = { started_at: string; cancelled_at: string | null; status: string };
export type PayRow = { amount_cents: number; paid_at: string };

export function bounds(now = new Date()) {
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevSame = new Date(Math.min(prevStart.getTime() + (now.getTime() - monthStart.getTime()), monthStart.getTime()));
  return { now, monthStart, prevStart, prevSame };
}

const inRange = (iso: string | null, a: Date, b: Date) => !!iso && new Date(iso) >= a && new Date(iso) < b;
// Actif à une date : déjà inscrit et pas encore résilié (les « suspendus » comptent comme abonnés)
export const activeAt = (subs: SubRow[], at: Date) =>
  subs.filter((s) => new Date(s.started_at) <= at && (!s.cancelled_at || new Date(s.cancelled_at) > at)).length;

export function kpis(subs: SubRow[], pays: PayRow[], now = new Date()) {
  const { monthStart, prevStart, prevSame } = bounds(now);
  const sum = (a: Date, b: Date) => pays.filter((p) => inRange(p.paid_at, a, b)).reduce((x, p) => x + p.amount_cents, 0);
  return {
    active: { now: subs.filter((s) => s.status === "active").length, prev: activeAt(subs, prevSame) },
    fresh: { now: subs.filter((s) => inRange(s.started_at, monthStart, now)).length, prev: subs.filter((s) => inRange(s.started_at, prevStart, prevSame)).length },
    churn: { now: subs.filter((s) => inRange(s.cancelled_at, monthStart, now)).length, prev: subs.filter((s) => inRange(s.cancelled_at, prevStart, prevSame)).length },
    revenue: { now: sum(monthStart, now) / 100, prev: sum(prevStart, prevSame) / 100 },
  };
}

// Abonnés actifs à la fin de chacun des 6 derniers mois (le dernier point = aujourd'hui)
export function curve(subs: SubRow[], now = new Date()) {
  return Array.from({ length: 6 }, (_, i) => {
    const k = 5 - i;
    const at = k === 0 ? now : new Date(now.getFullYear(), now.getMonth() - k + 1, 0, 23, 59, 59);
    return { at, value: activeAt(subs, at) };
  });
}
