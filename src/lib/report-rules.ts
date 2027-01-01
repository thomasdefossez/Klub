// Reporting : quels chiffres montrer et comment les additionner. Sans dépendance serveur (testé par npm test).
// La base donne les mouvements par mois (report_data), tout le reste s'en déduit ici. L'IA ne fait que choisir dans ces listes.
export const METRICS = ["mrr", "subscribers", "arpa", "new", "cancelled", "churn", "revenue", "failed"] as const;
export type Metric = (typeof METRICS)[number];
export const SPLITS = ["none", "offer", "rhythm", "source", "client", "reason"] as const;
export type Split = (typeof SPLITS)[number];
export const CHARTS = ["line", "bars", "share"] as const;
export type Chart = (typeof CHARTS)[number];
export const SPANS = [3, 6, 12, 24] as const;
export type Span = (typeof SPANS)[number];
export type Spec = { metric: Metric; split: Split; months: Span; chart: Chart };

type Dims = { offer: string; source: string; client: string };
export type ReportData = {
  month: string; // « AAAA-MM » en cours, à Paris
  days: Record<"subs" | "subs30" | "subs60" | "mrr" | "mrr30" | "fresh" | "fresh30" | "lost" | "lost30" | "leaving" | "leaving_mrr", number>;
  moves: (Dims & { m: string; n: number; c: number; p: number; up: number; down: number })[];
  money: (Dims & { m: string; paid: number; failed: number })[];
  reasons: { m: string; reason: string; n: number }[];
};
export type OfferRef = { id: string; kind: string };
/** `key` : valeur du découpage, « all » sans découpage, « rest » au-delà de 4. `null` : rien à calculer ce mois-là. */
export type Series = { key: string; values: (number | null)[]; total: number | null };
export type Report = { spec: Spec; months: string[]; series: Series[]; total: Series; /** le dernier mois est en cours, donc incomplet */ partial: boolean };

/** Montants en centimes */
export const MONEY: readonly Metric[] = ["mrr", "arpa", "revenue"];
/** Mesuré à la fin du mois ; les autres s'additionnent pendant le mois */
const STOCK: readonly Metric[] = ["mrr", "subscribers", "arpa"];
/** Un rapport ne s'additionne pas d'un groupe à l'autre */
const RATIO: readonly Metric[] = ["arpa", "churn"];
export const isStock = (m: Metric) => STOCK.includes(m);
const MAX_SERIES = 4;
const ORDER = ["month", "quarter", "year", "checkout", "import", "manual", "individual", "organization", "price", "time", "content", "other"];

const pick = <T,>(list: readonly T[], v: unknown, or: T) => (list.includes(v as T) ? (v as T) : or);

/** Rend toujours une demande que l'on sait dessiner, quoi qu'on ait reçu (IA ou ancienne carte). */
export function cleanSpec(x: unknown): Spec {
  const r = (x ?? {}) as Record<string, unknown>;
  let metric = pick(METRICS, r.metric, "mrr");
  const split = pick(SPLITS, r.split, "none");
  if (split === "reason") metric = "cancelled"; // la raison n'existe que pour un départ
  let chart = pick(CHARTS, r.chart, isStock(metric) ? "line" : "bars");
  if (chart === "share" && split === "none") chart = isStock(metric) ? "line" : "bars";
  if (chart === "bars" && RATIO.includes(metric) && split !== "none") chart = "line"; // des taux empilés ne veulent rien dire
  return { metric, split, months: pick(SPANS, Number(r.months), 12), chart };
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const i = y * 12 + m - 1 + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** Mois montrés : jamais de longue ligne à zéro avant le premier abonné, mais au moins trois points. */
function monthsOf(d: ReportData, span: number, last: string): string[] {
  const known = [...d.moves, ...d.money, ...d.reasons].map((x) => x.m);
  const first = known.includes("") ? "" : known.reduce((a, b) => (b < a ? b : a), last);
  const all = Array.from({ length: span }, (_, i) => addMonths(last, i - span + 1));
  return all.filter((m, i) => i >= span - 3 || first === "" || m >= first);
}

type Cell = { subs: number; mrr: number; start: number; n: number; c: number; paid: number; failed: number; r: number };
function valueOf(metric: Metric, byReason: boolean, c: Cell): number | null {
  switch (metric) {
    case "mrr": return c.mrr;
    case "subscribers": return c.subs;
    case "arpa": return c.subs ? c.mrr / c.subs : null;
    case "new": return c.n;
    case "cancelled": return byReason ? c.r : c.c;
    case "churn": return c.start ? (c.c / c.start) * 100 : null;
    case "revenue": return c.paid;
    case "failed": return c.failed;
  }
}

export function buildReport(d: ReportData, offers: OfferRef[], raw: Spec): Report {
  const spec = cleanSpec(raw);
  const { metric, split } = spec;
  // Un taux de départ calculé au milieu du mois serait toujours trop beau : on s'arrête au dernier mois complet
  const last = metric === "churn" ? addMonths(d.month, -1) : d.month;
  const months = monthsOf(d, spec.months, last);
  const kinds = new Map(offers.map((o) => [o.id, o.kind]));
  const keyOf = (x: Dims) => (split === "none" || split === "reason" ? "all" : split === "rhythm" ? kinds.get(x.offer) ?? "rest" : x[split] ?? "rest");

  const cells = (keep: (key: string) => boolean): Cell[] => {
    const moves = d.moves.filter((x) => keep(keyOf(x))), money = d.money.filter((x) => keep(keyOf(x))), reasons = d.reasons.filter((x) => keep(x.reason));
    let subs = 0, mrr = 0;
    for (const x of moves) if (x.m < months[0]) { subs += x.n - x.c - x.p; mrr += x.up - x.down; }
    return months.map((m) => {
      const c: Cell = { subs: 0, mrr: 0, start: subs, n: 0, c: 0, paid: 0, failed: 0, r: 0 };
      for (const x of moves) if (x.m === m) { c.n += x.n; c.c += x.c; subs += x.n - x.c - x.p; mrr += x.up - x.down; }
      for (const x of money) if (x.m === m) { c.paid += x.paid; c.failed += x.failed; }
      if (split === "reason") for (const x of reasons) if (x.m === m) c.r += x.n;
      c.subs = subs;
      c.mrr = Math.max(0, Math.round(mrr));
      return c;
    });
  };
  const make = (key: string, keep: (k: string) => boolean): Series => {
    const cs = cells(keep);
    const values = cs.map((c) => valueOf(metric, split === "reason", c));
    const sum = (f: (c: Cell) => number) => cs.reduce((a, c) => a + f(c), 0);
    const total = isStock(metric) ? values[values.length - 1]
      : metric === "churn" ? (sum((c) => c.start) ? (sum((c) => c.c) / sum((c) => c.start)) * 100 : null) // moyenne par mois
      : values.reduce<number>((a, v) => a + (v ?? 0), 0);
    return { key, values, total };
  };
  const total = make("all", () => true);
  if (split === "none") return { spec, months, series: [total], total, partial: last === d.month };

  const keys = [...new Set(split === "reason" ? d.reasons.map((x) => x.reason) : [...d.moves, ...d.money].map(keyOf))];
  // Les plus gros groupes, pesés en abonnés (ou en réponses) ; puis un ordre fixe, pour qu'une offre garde sa couleur
  const weight = (k: string) => cells((x) => x === k).reduce((a, c) => a + (split === "reason" ? c.r : c.subs + c.n), 0);
  const order = split === "offer" ? offers.map((o) => o.id) : ORDER;
  const kept = keys.filter((k) => k !== "rest").map((k) => ({ k, w: weight(k) })).filter((x) => x.w > 0).sort((a, b) => b.w - a.w || (a.k < b.k ? -1 : 1))
    .slice(0, MAX_SERIES).map((x) => x.k).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const series = kept.map((k) => make(k, (x) => x === k));
  const rest = make("rest", (x) => !kept.includes(x));
  if (rest.values.some(Boolean)) series.push(rest);
  return { spec, months, series, total, partial: last === d.month };
}

/** Graduations rondes, zéro compris. `whole` : des abonnés ou des paiements, jamais de demi. */
export function ticks(min: number, max: number, whole = false): number[] {
  const lo = Math.min(min, 0), hi = Math.max(max, 0) || (lo ? 0 : 1);
  const raw = (hi - lo) / 3, pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((x) => x * pow).find((x) => x >= raw && (!whole || Number.isInteger(x))) ?? 1;
  const from = Math.floor(lo / step), to = Math.ceil(hi / step);
  return Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toPrecision(12)));
}

/** Évolution en % ; `null` quand le départ est à zéro. */
export const change = (from: number | null | undefined, to: number | null | undefined) => (from && to !== null && to !== undefined ? ((to - from) / from) * 100 : null);

/** Ce qu'il faut comparer sur une carte : un niveau du début à aujourd'hui, un flux d'un mois complet au précédent. */
export function trendOf(r: Report): { from: number | null; to: number | null; fromMonth: string; toMonth: string } | null {
  const v = r.total.values;
  const end = v.length - 1 - (r.partial && !isStock(r.spec.metric) ? 1 : 0);
  const start = isStock(r.spec.metric) ? 0 : end - 1;
  return start < 0 || end <= start ? null : { from: v[start], to: v[end], fromMonth: r.months[start], toMonth: r.months[end] };
}

export type Insight =
  | { kind: "growth"; way: "up" | "down" | "flat"; cents: number; pct: number | null; fresh: number; lost: number }
  | { kind: "leaving"; n: number; cents: number }
  | { kind: "churn"; way: "up" | "down" | "flat"; rate: number; stay: number }
  | { kind: "reason"; reason: string; n: number; of: number }
  | { kind: "weight"; offer: string; pct: number };

/** « Ce que disent tes chiffres » : règles fixes, sans IA. Rien n'est dit quand l'échantillon est trop petit pour conclure. */
export function insights(d: ReportData, offers: OfferRef[]): Insight[] {
  const k = d.days;
  const out: Insight[] = [];
  if (!k.subs && !k.subs30) return out;
  const diff = k.mrr - k.mrr30;
  out.push({ kind: "growth", way: diff > 0 ? "up" : diff < 0 ? "down" : "flat", cents: Math.abs(diff), pct: change(k.mrr30, k.mrr), fresh: k.fresh, lost: k.lost });
  if (k.leaving > 0) out.push({ kind: "leaving", n: k.leaving, cents: k.leaving_mrr });
  if (k.subs30 >= 20 && k.lost > 0) {
    const rate = (k.lost / k.subs30) * 100, before = k.subs60 >= 20 ? (k.lost30 / k.subs60) * 100 : rate;
    out.push({ kind: "churn", way: rate > before * 1.1 ? "up" : rate < before * 0.9 ? "down" : "flat", rate, stay: Math.round(100 / rate) });
  }
  const recent = d.reasons.filter((r) => r.m > addMonths(d.month, -3));
  const of = recent.reduce((a, r) => a + r.n, 0);
  if (of >= 5) {
    const sums = new Map<string, number>();
    for (const r of recent) sums.set(r.reason, (sums.get(r.reason) ?? 0) + r.n);
    const [first, second] = [...sums].sort((a, b) => b[1] - a[1]);
    if (!second || first[1] > second[1]) out.push({ kind: "reason", reason: first[0], n: first[1], of });
  }
  const share = buildReport(d, offers, { metric: "mrr", split: "offer", months: 3, chart: "share" });
  const top = share.series.filter((s) => s.key !== "rest").sort((a, b) => (b.total ?? 0) - (a.total ?? 0))[0];
  if (k.subs >= 20 && share.series.length > 1 && share.total.total && (top.total ?? 0) / share.total.total >= 0.5) out.push({ kind: "weight", offer: top.key, pct: ((top.total ?? 0) / share.total.total) * 100 });
  return out.slice(0, 4);
}

const NUMBER = /\d{1,3}(?:[\s.,'’]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g;
const numbers = (s: string) => (s.match(NUMBER) ?? []).map((n) => n.replace(/\s/g, ""));
/** Nombres écrits par l'IA qui ne sont pas, tels quels, dans ce que Klubo lui a donné. Un seul suffit à écarter le texte. */
export function inventedNumbers(text: string, given: string): string[] {
  const ok = new Set(numbers(given));
  return numbers(text).filter((n) => !ok.has(n));
}
