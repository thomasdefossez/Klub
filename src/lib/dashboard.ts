// Périodes du tableau de bord (pures, testables). « Ce mois-ci » est comparé à la même période du mois précédent
// (du 1er au même jour), pour comparer ce qui est comparable. Les totaux viennent de la base (dashboard_figures).
export type Figures = {
  active: number; active_prev: number; fresh: number; fresh_prev: number; churn: number; churn_prev: number;
  revenue: number; revenue_prev: number; curve: number[];
};

export function bounds(now = new Date()) {
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevSame = new Date(Math.min(prevStart.getTime() + (now.getTime() - monthStart.getTime()), monthStart.getTime()));
  return { now, monthStart, prevStart, prevSame };
}

/** Dates de la courbe : la fin de chacun des 5 mois précédents, puis maintenant. */
export function curveDates(now = new Date()) {
  return Array.from({ length: 6 }, (_, i) => (i === 5 ? now : new Date(now.getFullYear(), now.getMonth() + i - 4, 0, 23, 59, 59)));
}
