import test from "node:test";
import assert from "node:assert/strict";
import { buildReport, cleanSpec, insights, inventedNumbers, ticks, trendOf } from "../src/lib/report-rules.ts";

const dims = { source: "checkout", client: "individual" };
const mv = (m, offer, n, c, up, down, p = 0) => ({ m, offer, ...dims, n, c, p, up, down });
const offers = [{ id: "A", kind: "month" }, { id: "B", kind: "year" }];
const days = { subs: 33, subs30: 30, subs60: 30, mrr: 33000, mrr30: 30000, fresh: 5, fresh30: 0, lost: 2, lost30: 0, leaving: 0, leaving_mrr: 0 };
const data = {
  month: "2026-03", days,
  moves: [mv("", "A", 20, 0, 20000, 0), mv("", "B", 10, 0, 10000, 0), mv("2026-02", "A", 5, 2, 5000, 2000), mv("2026-03", "B", 1, 0, 1000, 0, 1)],
  money: [{ m: "2026-02", offer: "A", ...dims, paid: 7000, failed: 1 }, { m: "2026-02", offer: null, ...dims, paid: 500, failed: 0 }],
  reasons: [{ m: "2026-02", reason: "price", n: 4 }, { m: "2026-02", reason: "time", n: 1 }],
};
const spec = (x) => cleanSpec({ months: 3, ...x });

test("les niveaux cumulent tout le passé, arrivées moins départs et pauses", () => {
  const r = buildReport(data, offers, spec({ metric: "subscribers" }));
  assert.deepEqual(r.months, ["2026-01", "2026-02", "2026-03"]);
  assert.deepEqual(r.total.values, [30, 33, 33]);
  assert.equal(r.total.total, 33);
  assert.deepEqual(buildReport(data, offers, spec({ metric: "mrr" })).total.values, [30000, 33000, 34000]);
});

test("le taux de résiliation s'arrête au dernier mois complet", () => {
  const r = buildReport(data, offers, spec({ metric: "churn" }));
  assert.equal(r.months.at(-1), "2026-02");
  assert.equal(r.partial, false);
  assert.equal(r.total.values.at(-1).toFixed(2), "6.67");
});

test("découpage : ordre des offres, et le total reste la somme des parts", () => {
  const r = buildReport(data, offers, spec({ metric: "revenue", split: "offer" }));
  assert.deepEqual(r.series.map((s) => [s.key, s.total]), [["A", 7000], ["B", 0], ["rest", 500]]);
  assert.equal(r.series.reduce((a, s) => a + s.total, 0), r.total.total);
  const many = { ...data, moves: Array.from({ length: 7 }, (_, i) => mv("", `o${i}`, 10 - i, 0, 1000, 0)) };
  const big = buildReport(many, Array.from({ length: 7 }, (_, i) => ({ id: `o${6 - i}`, kind: "month" })), spec({ metric: "subscribers", split: "offer" }));
  assert.deepEqual(big.series.map((s) => s.key), ["o3", "o2", "o1", "o0", "rest"]);
  assert.equal(big.series.at(-1).total, 6 + 5 + 4);
});

test("les raisons comptent les réponses, pas les résiliations", () => {
  const r = buildReport(data, offers, spec({ metric: "mrr", split: "reason", chart: "share" }));
  assert.equal(r.spec.metric, "cancelled");
  assert.deepEqual(r.series.map((s) => [s.key, s.total]), [["price", 4], ["time", 1]]);
  assert.equal(r.total.total, 5);
});

test("une demande bizarre donne toujours un graphique possible", () => {
  assert.deepEqual(cleanSpec({ metric: "x", split: "y", months: 7, chart: "z" }), { metric: "mrr", split: "none", months: 12, chart: "line" });
  assert.equal(cleanSpec({ metric: "churn", split: "offer", chart: "bars" }).chart, "line");
  assert.equal(cleanSpec({ metric: "new", chart: "share" }).chart, "bars");
  assert.equal(cleanSpec(null).metric, "mrr");
  const empty = { month: "2026-03", days: {}, moves: [], money: [], reasons: [] };
  assert.equal(buildReport(empty, [], spec({ metric: "arpa", split: "offer" })).total.total, null);
});

test("un mois en cours n'est jamais comparé à un mois complet", () => {
  const t = trendOf(buildReport(data, offers, spec({ metric: "new" })));
  assert.deepEqual([t.fromMonth, t.toMonth, t.from, t.to], ["2026-01", "2026-02", 0, 5]);
});

test("ce qu'il faut retenir : rien d'affirmé sur un petit nombre", () => {
  const said = insights(data, offers);
  assert.deepEqual(said.map((i) => i.kind), ["growth", "churn", "reason", "weight"]);
  assert.equal(said[0].cents, 3000);
  assert.equal(said[1].stay, 15);
  assert.deepEqual(insights({ ...data, reasons: [], days: { ...days, subs: 4, subs30: 3 } }, offers).map((i) => i.kind), ["growth"]);
  assert.deepEqual(insights({ ...data, days: { ...days, subs: 0, subs30: 0 } }, offers), []);
});

test("un nombre inventé par l'IA est repéré, un nombre recopié passe", () => {
  const given = "mars 2026: 1\u202f234,50\u00a0€ ; +12\u00a0% ; 18";
  assert.deepEqual(inventedNumbers("En mars 2026, 1 234,50 €, soit 12 % et 18, 12.", given), []);
  assert.deepEqual(inventedNumbers("Environ 1 300 €, soit 13 %.", given), ["1300", "13"]);
  assert.deepEqual(inventedNumbers("It was 1,234.50 or 5", "1,234.50"), ["5"]);
});

test("graduations rondes autour du zéro", () => {
  assert.deepEqual(ticks(0, 95), [0, 50, 100]);
  assert.deepEqual(ticks(-30, 80), [-50, 0, 50, 100]);
  assert.deepEqual(ticks(0, 0), [0, 0.5, 1]);
  assert.deepEqual(ticks(0, 0, true), [0, 1]);
  assert.deepEqual(ticks(0, 7, true), [0, 5, 10]);
});
