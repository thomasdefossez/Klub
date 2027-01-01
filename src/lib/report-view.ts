import "server-only";
import type { getFormatter, getTranslations } from "next-intl/server";
import type { ChartProps } from "@/components/ReportChart";
import { change, isStock, MONEY, ticks, trendOf, type Metric, type OfferRef, type Report } from "@/lib/report-rules";

type F = Awaited<ReturnType<typeof getFormatter>>;
type T = Awaited<ReturnType<typeof getTranslations>>;
export type NamedOffer = OfferRef & { name: string | null };

// Ordre validé pour les daltoniens (voisines distinctes, 3:1 sur blanc) ; le gris est réservé à « Autres »
const COLORS = ["#5B3FD9", "#E0327E", "#1F9BC9", "#B87900"];
const REST = "#8A84A0";

/** Mise en forme commune à l'écran et au texte donné à l'IA : un nombre est écrit partout de la même façon. */
export function reportText(f: F, t: T, offers: NamedOffer[]) {
  const euro = (cents: number, digits = 0) => f.number(cents / 100, { style: "currency", currency: "EUR", minimumFractionDigits: digits, maximumFractionDigits: digits });
  const pct = (v: number) => f.number(v / 100, { style: "percent", maximumFractionDigits: Math.abs(v) < 10 ? 1 : 0 });
  const value = (m: Metric, v: number | null) =>
    v === null ? "–" : m === "churn" ? pct(v) : m === "arpa" ? euro(v, 2) : MONEY.includes(m) ? euro(v) : f.number(v);
  const month = (m: string, style: "short" | "long" = "short") => f.dateTime(new Date(`${m}-15T12:00:00Z`), { month: style, ...(style === "long" && { year: "numeric" as const }) });
  const byId = new Map(offers.map((o) => [o.id, o]));
  const name = (r: Report, key: string): string => {
    if (key === "all") return t(`report.metric.${r.spec.metric}`);
    if (key === "rest") return t("report.rest");
    if (r.spec.split === "offer") { const o = byId.get(key); return o ? o.name ?? t(`offer.${o.kind}`) : t("report.rest"); }
    if (r.spec.split === "rhythm") return t(`offer.${key}`);
    if (r.spec.split === "reason") return t(`retention.reason.${key}`);
    return t(`report.${r.spec.split}.${key}`);
  };
  const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${pct(Math.abs(v))}`;
  return { euro, pct, value, month, name, signed };
}
export type ReportText = ReturnType<typeof reportText>;

/** Centimes → euros pour tracer ; le reste tel quel. */
const plotted = (m: Metric, v: number | null) => (v !== null && MONEY.includes(m) ? v / 100 : v);

export function chartOf(r: Report, x: ReportText, f: F, t: T, label: string): ChartProps {
  const m = r.spec.metric;
  const kind = r.spec.chart;
  const series = r.series.map((s, i) => ({
    name: x.name(r, s.key), color: s.key === "rest" ? REST : COLORS[i % COLORS.length],
    values: s.values.map((v) => plotted(m, v)), texts: s.values.map((v) => x.value(m, v)),
    total: plotted(m, s.total), totalText: x.value(m, s.total),
  }));
  return frame({ kind, series, months: r.months, partial: r.partial && !isStock(m), money: MONEY.includes(m), percent: m === "churn" }, x, f, t, label);
}

/** Revenu gagné et perdu chaque mois : les pertes descendent sous la ligne du zéro. */
export function movesChart(d: { months: string[]; up: number[]; down: number[] }, x: ReportText, f: F, t: T): ChartProps {
  const one = (name: string, color: string, cents: number[], sign: 1 | -1) => ({
    name, color, values: cents.map((c) => (sign * c) / 100), texts: cents.map((c) => `${c ? (sign > 0 ? "+" : "−") : ""}${x.euro(c)}`), total: null, totalText: "",
  });
  return frame({ kind: "bars", months: d.months, partial: true, money: true, percent: false, series: [one(t("report.gained"), COLORS[0], d.up, 1), one(t("report.lost"), COLORS[1], d.down, -1)] }, x, f, t, t("report.movesTitle"));
}

function frame(i: { kind: ChartProps["kind"]; series: ChartProps["series"]; months: string[]; partial: boolean; money: boolean; percent: boolean }, x: ReportText, f: F, t: T, label: string): ChartProps {
  const columns = i.months.map((_, n) => i.series.map((s) => s.values[n] ?? 0));
  const all = i.kind === "bars"
    ? columns.flatMap((c) => [c.reduce((a, v) => a + Math.max(0, v), 0), c.reduce((a, v) => a + Math.min(0, v), 0)])
    : columns.flat();
  const marks = ticks(Math.min(0, ...all), Math.max(0, ...all), !i.money && !i.percent);
  const big = Math.max(...marks.map(Math.abs)) >= (i.money ? 1000 : 10_000); // « 1,5 k€ » : tient sur téléphone
  const tick = (v: number) => i.percent ? f.number(v / 100, { style: "percent", maximumFractionDigits: 1 })
    : f.number(v, { ...(i.money && { style: "currency" as const, currency: "EUR" }), minimumFractionDigits: 0, maximumFractionDigits: big || Number.isInteger(v) ? (big ? 1 : 0) : 2, ...(big && { notation: "compact" as const }) });
  return { kind: i.kind, label, series: i.series, partial: i.partial, ticks: marks.map((v) => ({ at: v, text: tick(v) })), months: i.months.map((m) => ({ short: x.month(m), long: x.month(m, "long") })), ongoing: t("report.ongoing") };
}

/** Grand chiffre d'une carte, et ce à quoi on le compare. */
export function headline(r: Report, x: ReportText, t: T) {
  const m = r.spec.metric;
  const tr = trendOf(r);
  const pct = tr && change(tr.from, tr.to);
  const upIsGood = !["cancelled", "churn", "failed"].includes(m);
  return {
    value: x.value(m, r.total.total),
    over: isStock(m) ? t("report.today") : t(m === "churn" ? "report.average" : "report.overMonths", { n: r.months.length }),
    trend: tr && pct !== null ? {
      good: Math.abs(pct) < 0.05 ? null : pct > 0 === upIsGood, sign: Math.sign(pct),
      // Un taux se compare à un taux : « +15 % » d'un pourcentage ne se comprend pas
      text: m === "churn" ? t("report.rates", { rate: x.pct(tr.to!), month: x.month(tr.toMonth, "long"), was: x.pct(tr.from!), before: x.month(tr.fromMonth, "long") })
        : t(isStock(m) ? "report.since" : "report.against", { d: x.signed(pct), month: x.month(isStock(m) ? tr.fromMonth : tr.toMonth, "long"), before: x.month(tr.fromMonth, "long") }),
    } : null,
  };
}

/** Tout ce que l'IA a le droit de citer, déjà calculé et mis en forme. Aucun abonné, seulement des totaux. */
export function factsText(r: Report, data: { subs: number; subs30: number; fresh: number; lost: number }, x: ReportText, t: T): string {
  const m = r.spec.metric;
  const lines = [
    `Metric: ${t(`report.metric.${m}`)} (${t(`report.help.${m}`)})`,
    `Period: ${x.month(r.months[0], "long")} to ${x.month(r.months[r.months.length - 1], "long")}, ${r.months.length} months, monthly`,
  ];
  if (r.partial && !isStock(m)) lines.push(`The last month (${x.month(r.months[r.months.length - 1], "long")}) has only just started or is still running: it is incomplete, never compare it with a full month.`);
  const count = r.partial && !isStock(m) ? r.months.length - 1 : r.months.length;
  const groups = r.spec.split === "none" ? [r.total] : [r.total, ...r.series];
  for (const s of groups) {
    const full = s.values.slice(0, count).map((v, i) => ({ v, at: r.months[i] })).filter((p): p is { v: number; at: string } => p.v !== null);
    lines.push("", s === r.total ? "ALL SUBSCRIBERS TOGETHER" : `GROUP "${x.name(r, s.key)}"`);
    lines.push(`By month: ${r.months.map((at, i) => `${x.month(at, "long")}: ${x.value(m, s.values[i])}`).join("; ")}`);
    lines.push(`${isStock(m) ? "Level today" : m === "churn" ? "Average per month" : "Sum over the period"}: ${x.value(m, s.total)}`);
    if (s !== r.total && !["arpa", "churn"].includes(m) && r.total.total) lines.push(`Share of the total: ${x.pct(((s.total ?? 0) / r.total.total) * 100)}`);
    if (full.length > 1) {
      const first = full[0], last = full[full.length - 1], prev = full[full.length - 2];
      const gap = (a: typeof first, b: typeof first) => { const p = change(a.v, b.v); return `from ${x.value(m, a.v)} (${x.month(a.at, "long")}) to ${x.value(m, b.v)} (${x.month(b.at, "long")}): ${b.v > a.v ? "up" : b.v < a.v ? "down" : "no change"}${m === "churn" ? "" : ` by ${x.value(m, Math.abs(b.v - a.v))}${p === null ? "" : `, ${x.signed(p)}`}`}`; };
      const now = r.partial && isStock(m); // un niveau se lit aujourd'hui, pas à la fin d'un mois complet
      lines.push(`${now ? "First month to today" : "First to last full month"}: ${gap(first, last)}`, `${now ? "End of last month to today" : "Last two full months"}: ${gap(prev, last)}`);
      const sorted = [...full].sort((a, b) => b.v - a.v);
      lines.push(`Highest: ${x.value(m, sorted[0].v)} (${x.month(sorted[0].at, "long")}); lowest: ${x.value(m, sorted[sorted.length - 1].v)} (${x.month(sorted[sorted.length - 1].at, "long")})`);
    }
  }
  lines.push("", `Context: ${x.value("subscribers", data.subs)} paying subscribers today, ${x.value("subscribers", data.subs30)} of them or others 30 days ago; over these 30 days, ${x.value("new", data.fresh)} joined and ${x.value("cancelled", data.lost)} cancelled.`);
  return lines.join("\n");
}
