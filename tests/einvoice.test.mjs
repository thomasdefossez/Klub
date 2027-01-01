import assert from "node:assert/strict";
import { test } from "node:test";
import { buildInvoice, frenchVat, isDay, nextStatus, parseAmount, parseEAddress, parseIban, parsePrefix, splitAddress, vatCents } from "../src/lib/einvoice-rules.ts";

test("montants : saisie française, arrondi de la TVA", () => {
  assert.equal(parseAmount("1 200,50 €"), 120050);
  assert.equal(parseAmount("1000"), 100000);
  for (const bad of ["", "0", "-5", "1,234", "abc", "9999999"]) assert.equal(parseAmount(bad), null);
  assert.equal(vatCents(9999, 210), 210);
  assert.equal(vatCents(100000, 0), 0);
});
test("IBAN, adresse électronique et dates", () => {
  assert.equal(parseIban("fr76 3000 6000 0112 3456 7890 189"), "FR7630006000011234567890189");
  assert.equal(parseIban("FR7630006000011234567890188"), null);
  assert.equal(parseEAddress(" 0225:315143296_146067 "), "315143296_146067");
  assert.equal(parseEAddress("73282932"), null);
  assert.equal(isDay("2027-02-29"), false);
  assert.equal(isDay("2028-02-29"), true);
  assert.equal(frenchVat("732829320"), "FR44732829320");
});
test("adresse libre du payeur", () => {
  assert.deepEqual(splitAddress("Service compta\n1 quai du Lac\n74000 Annecy"), { line1: "Service compta, 1 quai du Lac", postcode: "74000", city: "Annecy" });
  assert.deepEqual(splitAddress("1 quai du Lac"), { line1: "1 quai du Lac", postcode: "", city: "" });
});
const draft = {
  number: "TEST-2026-0001", issuedOn: "2026-12-25", dueOn: "2027-01-24", label: "Abonnement", netCents: 100000, vat: 210, iban: "FR7630006000011234567890189",
  seller: { name: "Burger Queen", siren: "000000002", vat: frenchVat("000000002"), line1: "809 avenue du Languedoc", postcode: "12100", city: "Millau" },
  buyer: { name: "Tricatel", siren: "73282932000074", vat: "", address: "732829320", line1: "1 rue du Test", postcode: "75001", city: "Paris" },
};
test("contenu : totaux, SIRET, franchise de TVA", () => {
  const i = buildInvoice(draft, "315143296_1");
  assert.equal(i.totals.total_with_vat, "1021.00");
  assert.equal(i.vat_break_down[0].vat_category_tax_amount, "21.00");
  assert.equal(i.buyer.legal_registration_identifier.value, "732829320");
  assert.deepEqual(i.buyer.identifiers, [{ scheme: "0009", value: "73282932000074" }]);
  const f = buildInvoice({ ...draft, vat: 0 }, "315143296_1");
  assert.equal(f.totals.total_with_vat, "1000.00");
  assert.equal(f.vat_break_down[0].vat_exemption_reason_code, "VATEX-FR-FRANCHISE");
  assert.equal("vat_identifier" in f.seller, false);
});
test("états : un accusé en retard n'efface pas la réponse du client", () => {
  assert.equal(nextStatus("sent", "fr:202"), "received");
  assert.equal(nextStatus("refused", "fr:203"), "refused");
  assert.equal(nextStatus("disputed", "fr:205"), "accepted");
  assert.equal(nextStatus("paid", "fr:210"), "paid");
  assert.equal(nextStatus("sent", "ppf:validated"), "sent");
});

test("préfixe des numéros : 2 à 8 signes, une lettre d'abord, TEST réservé", () => {
  assert.equal(parsePrefix(" monde "), "MONDE");
  assert.equal(parsePrefix("LM2"), "LM2");
  for (const bad of ["", "A", "TEST", "1AB", "A-B", "ÉCHO", "LA VIE", "TROPLONGG"]) assert.equal(parsePrefix(bad), null, bad);
});
