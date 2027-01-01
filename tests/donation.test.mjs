import assert from "node:assert/strict";
import { test } from "node:test";
import { donationSettings, parseDonation } from "../src/lib/donation-rules.ts";

test("un don va de 1 € à 1 000 €", () => {
  assert.equal(parseDonation("15"), 1500);
  assert.equal(parseDonation(" 7,50 "), 750);
  assert.equal(parseDonation("1000"), 100000);
  for (const v of ["0,99", "1000,01", "-5", "abc", "", "1e3", null, undefined]) assert.equal(parseDonation(v), null);
});

test("ouvrir les dons demande un but et trois montants différents", () => {
  const ok = { enabled: true, purpose: "Payer nos enquêtes", amounts: ["20", "5", "10"] };
  assert.deepEqual(donationSettings(ok), { enabled: true, purpose: "Payer nos enquêtes", amounts: [500, 1000, 2000] });
  assert.equal(donationSettings({ ...ok, purpose: "" }), "purpose");
  assert.equal(donationSettings({ ...ok, purpose: "x".repeat(301) }), "purpose");
  assert.equal(donationSettings({ ...ok, amounts: ["5", "5", "10"] }), "amounts");
  assert.equal(donationSettings({ ...ok, amounts: ["5", "", "10"] }), "amounts");
  assert.deepEqual(donationSettings({ ...ok, enabled: false, purpose: "" }), { enabled: false, purpose: null, amounts: [500, 1000, 2000] });
});
