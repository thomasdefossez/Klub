// Calcul des options et de la facture mensuelle. Lancer : npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { invoiceLines, monthOf, nextMonth, optionState, parisDay, prorata, totalCents } from "../src/lib/options-rules.ts";

const cat = (key, over = {}) => ({ key, billing: "month", mode: "paid", available: true, price_cents: 2900, next_price_cents: null, ...over });
const opt = (option_key, over = {}) => ({ option_key, state: "on", activated_on: "2026-12-23", ends_on: null, ...over });

test("les jours suivent l'heure de Paris, et décembre passe à janvier", () => {
  assert.equal(parisDay(new Date("2026-12-31T23:30:00Z")), "2027-01-01");
  assert.equal(monthOf("2026-12-23"), "2026-12-01");
  assert.equal(nextMonth("2026-12-01"), "2027-01-01");
  assert.equal(nextMonth("2026-09-01"), "2026-10-01");
});
test("prorata : jour d'activation compris, mois entier le 1er", () => {
  assert.deepEqual(prorata(9900, "2026-12-23"), { left: 9, cents: 2874 });
  assert.deepEqual(prorata(9900, "2027-02-01"), { left: 28, cents: 9900 });
  assert.equal(prorata(3100, "2026-12-31").cents, 100);
});
test("état : une option arrêtée reste ouverte jusqu'à sa date de fin", () => {
  assert.equal(optionState(undefined, "2026-12-23"), "no");
  assert.equal(optionState(opt("segments", { ends_on: "2027-01-01" }), "2026-12-31"), "stop");
  assert.equal(optionState(opt("segments", { ends_on: "2027-01-01" }), "2027-01-01"), "no");
  assert.equal(optionState(opt("segments", { state: "gift" }), "2027-01-01"), "gift");
});
test("facture : abonnés, options du mois, prorata et prestation du mois passé", () => {
  const p = {
    month: "2027-01-01", active: 3400, subsCents: 24000,
    catalog: [cat("segments"), cat("institutions", { price_cents: 9900 }), cat("assistant"), cat("onboarding", { billing: "once", price_cents: 50000 })],
    options: [opt("segments"), opt("institutions", { ends_on: "2027-01-01" }), opt("assistant", { state: "gift" }), opt("onboarding")],
    charges: [
      { id: "a", option_key: "segments", kind: "prorata", month: "2026-12-01", amount_cents: 842 },
      { id: "b", option_key: "onboarding", kind: "once", month: "2026-12-01", amount_cents: 50000 },
      { id: "c", option_key: "segments", kind: "prorata", month: "2027-01-01", amount_cents: 1 },
    ],
  };
  const lines = invoiceLines(p);
  assert.deepEqual(lines.map((l) => [l.kind, l.key ?? null, l.cents]), [["subs", null, 24000], ["option", "segments", 2900], ["prorata", "segments", 842], ["once", "onboarding", 50000]]);
  assert.equal(totalCents(lines), 77742);
});
test("facture : jamais deux fois le mois d'activation, et rien pour une option comprise", () => {
  const base = { month: "2027-01-01", active: 10, subsCents: 0, charges: [] };
  assert.deepEqual(invoiceLines({ ...base, catalog: [cat("segments")], options: [opt("segments", { activated_on: "2027-01-01" })] }), []);
  assert.deepEqual(invoiceLines({ ...base, catalog: [cat("segments", { mode: "incl" })], options: [opt("segments")] }), []);
  // Option retirée du catalogue : le média qui l'a déjà continue de la payer
  assert.equal(totalCents(invoiceLines({ ...base, catalog: [cat("segments", { mode: "off" })], options: [opt("segments")] })), 2900);
});
test("estimation du mois prochain : au prix du mois prochain", () => {
  const p = { month: "2027-01-01", active: 0, subsCents: 0, catalog: [cat("segments", { next_price_cents: 3900 })], options: [opt("segments")], charges: [] };
  assert.equal(totalCents(invoiceLines(p)), 2900);
  assert.equal(totalCents(invoiceLines({ ...p, upcoming: true })), 3900);
});
