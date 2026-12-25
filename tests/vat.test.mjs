import assert from "node:assert/strict";
import { test } from "node:test";
import { parseVat, taxRateParams, vatRates } from "../src/lib/vat-rules.ts";

test("le formulaire n'accepte que les taux permis", () => {
  for (const r of vatRates) assert.equal(parseVat(String(r)), r);
  assert.equal(parseVat(""), null);
  for (const bad of ["1960", "2.1", "0210", " 210", null, undefined, 210]) assert.equal(parseVat(bad), undefined);
});

test("la TVA est comprise dans le prix, et l'absence de TVA est écrite sur la facture", () => {
  assert.deepEqual(vatRates.map((r) => taxRateParams(r).percentage), [20, 10, 5.5, 2.1, 0]);
  assert.ok(vatRates.every((r) => taxRateParams(r).inclusive));
  assert.match(taxRateParams(0).display_name, /293 B/);
  assert.ok(vatRates.every((r) => taxRateParams(r).display_name.length <= 50)); // limite de Stripe
});
