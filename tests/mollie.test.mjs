// Règles Mollie sans réseau ni base. Lancer : npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { cardExpiry, checkoutUrl, eur, methodOf, outcome, reversal } from "../src/lib/mollie-rules.ts";

const pay = (o = {}) => ({ id: "tr_1", status: "paid", amount: eur(990), ...o });
const m = (value) => ({ currency: "EUR", value });

test("montants : toujours deux décimales, sans erreur d'arrondi", () => {
  assert.deepEqual(eur(990), m("9.90"));
  assert.deepEqual(eur(0), m("0.00"));
  assert.deepEqual(eur(1000000), m("10000.00"));
});

test("résultat : un prélèvement en route n'est ni payé ni refusé", () => {
  assert.equal(outcome(pay()), "paid");
  for (const status of ["failed", "canceled", "expired"]) assert.equal(outcome(pay({ status })), "failed");
  for (const status of ["open", "pending", "authorized", "inconnu"]) assert.equal(outcome(pay({ status })), null);
});

test("argent reparti : contesté, remboursé en entier, mais pas remboursé en partie", () => {
  assert.equal(reversal(pay()), null);
  assert.equal(reversal(pay({ amountChargedBack: m("9.90") })), "disputed");
  assert.equal(reversal(pay({ amountRefunded: m("9.90") })), "refunded");
  assert.equal(reversal(pay({ amountRefunded: m("5.00"), amountChargedBack: m("0.00") })), null);
  assert.equal(reversal(pay({ amount: m("0.00"), amountRefunded: m("0.00") })), null); // carte enregistrée pour 0 €
});

test("expiration de carte, selon les deux écritures de Mollie", () => {
  assert.equal(cardExpiry("12/28"), "12/2028");
  assert.equal(cardExpiry("2028-12-31"), "12/2028");
  for (const x of [null, undefined, "", "demain"]) assert.equal(cardExpiry(x), null);
});

test("moyen de paiement : les 4 derniers caractères seulement", () => {
  const card = methodOf(pay({ sequenceType: "first", mandateId: "mdt_1", method: "creditcard", details: { cardNumber: "6787", cardLabel: "Visa", cardExpiryDate: "2028-12-31" } }));
  assert.deepEqual(card, { first: true, mandate: "mdt_1", method: "creditcard", label: "Visa", last4: "6787", expires: "12/2028" });
  assert.equal(methodOf(pay({ details: { consumerAccount: "FR76 3000 6000 0112 3456 7890 189" } })).last4, "0189");
  assert.equal(methodOf(pay({ details: null })).last4, null);
});

test("on n'envoie un lecteur que chez Mollie", () => {
  const at = (href) => checkoutUrl(pay({ _links: { checkout: { href } } }));
  assert.equal(at("https://www.mollie.com/checkout/x"), "https://www.mollie.com/checkout/x");
  for (const bad of ["http://www.mollie.com/x", "https://mollie.com.pirate.example/x", "https://notmollie.com/x", "javascript:alert(1)", ""]) assert.equal(at(bad), null);
  assert.equal(checkoutUrl(pay()), null);
});
