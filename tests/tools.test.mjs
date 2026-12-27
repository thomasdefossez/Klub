// Outils gratuits de la page Goodies & Tools. Lancer : npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { churn, parseAmount, planChange, revenuePerThousand, robotsRules, stripeFees } from "../src/lib/tools.ts";

test("nombres saisis à la française, à l'anglaise ou à l'allemande", () => {
  for (const [raw, n] of [["9,90", 9.9], ["9.90", 9.9], ["1 200", 1200], ["1\u202f200", 1200], ["1.200", 1200], ["1,234.50", 1234.5], ["1.234,50", 1234.5], ["400000", 400000], ["0", 0]]) assert.equal(parseAmount(raw), n, raw);
  for (const raw of ["", "abc", "-5", "1,2,3", "9,"]) assert.ok(Number.isNaN(parseAmount(raw)), raw);
});

test("désabonnement : les taux se composent", () => {
  const m = churn(1000, 50, "month");
  assert.equal(m.rate, 0.05);
  assert.equal(m.yearly.toFixed(4), "0.4596");
  assert.equal(m.months.toFixed(1), "20.0");
  assert.equal(churn(1000, 300, "year").yearly.toFixed(4), "0.3000");
  assert.equal(churn(1000, 0, "month").months, null);
  assert.equal(churn(100, 101, "month"), null);
  assert.equal(churn(0, 0, "month"), null);
});

test("revenu pour 1 000 lectures", () => {
  assert.deepEqual(revenuePerThousand(400000, 4000, 1000), { total: 12.5, subs: 10, ads: 2.5, lift: 6000 });
  assert.equal(revenuePerThousand(0, 1, 1), null);
});

test("frais Stripe", () => {
  assert.deepEqual(stripeFees(10, "eea", false), { fee: 0.4, net: 9.6, share: 0.04 });
  assert.equal(stripeFees(10, "eea", true).fee, 0.47);
  assert.equal(stripeFees(10, "sepa", false).fee, 0.35);
  assert.equal(stripeFees(NaN, "eea", true), null);
});

test("changement de formule", () => {
  assert.deepEqual(planChange(10, 20, 30, 15), { credit: 5, charge: 10, due: 5, next: 20 });
  assert.equal(planChange(20, 10, 30, 15).due, -5);
  assert.equal(planChange(10, 20, 30, 31), null);
});

test("robots.txt : seulement les familles choisies", () => {
  assert.equal(robotsRules([]), "");
  const training = robotsRules(["training"]);
  assert.match(training, /^User-agent: GPTBot\n/);
  assert.match(training, /\nDisallow: \/$/);
  assert.doesNotMatch(training, /OAI-SearchBot|ChatGPT-User/);
});
