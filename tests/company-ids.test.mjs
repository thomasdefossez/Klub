import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCompanyIds as parse } from "../src/lib/company-ids.ts";

test("SIREN et SIRET : espaces retirés, clé vérifiée", () => {
  assert.deepEqual(parse("732 829 320", "", "siret"), { ok: { siren: "732829320", vat_number: "" } });
  assert.deepEqual(parse("732 829 320 00074", "", "siret"), { ok: { siren: "73282932000074", vat_number: "" } });
  assert.deepEqual(parse("73282932000074", "", "siren"), { ok: { siren: "732829320", vat_number: "" } });
  assert.deepEqual(parse("356 000 000 49837", "", "siret"), { ok: { siren: "35600000049837", vat_number: "" } }); // La Poste
  for (const bad of ["732829321", "7328293", "abcdefghi", "000000000"]) assert.deepEqual(parse(bad, "", "siret"), { error: "siren" });
});

test("numéro de TVA : clé française, pays de l'Union, accord avec le SIREN", () => {
  assert.deepEqual(parse("732829320", "fr 44 732 829 320", "siren"), { ok: { siren: "732829320", vat_number: "FR44732829320" } });
  assert.deepEqual(parse("", "BE0123456789", "siret"), { ok: { siren: "", vat_number: "BE0123456789" } });
  for (const bad of ["FR45732829320", "FR732829320", "US123456789", "44732829320"]) assert.deepEqual(parse("", bad, "siret"), { error: "vat" });
  assert.deepEqual(parse("356000000", "FR44732829320", "siret"), { error: "mismatch" });
  assert.deepEqual(parse("", "", "siret"), { ok: { siren: "", vat_number: "" } });
});
