// Règles PayPal (sans réseau). Lancer : npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { approveUrl, centsOf, cleanKey, eur, paymentStatus, planBody, stateOf } from "../src/lib/paypal-rules.ts";

const paid = { amount: eur(900), time: "2027-01-05T10:00:00Z" };
const refused = { amount: eur(900), time: "2027-02-05T10:00:00Z" };
const state = (status, billing_info = {}, held) => stateOf({ id: "I-1", status, billing_info }, held);

test("l'état de PayPal dans les mots de Klubo", () => {
  assert.equal(state("APPROVAL_PENDING"), "pending");
  assert.equal(state("APPROVED"), "pending");
  assert.equal(state("ACTIVE", { last_payment: paid, failed_payments_count: 0, outstanding_balance: eur(0) }), "active");
  assert.equal(state("ACTIVE", { last_payment: paid, last_failed_payment: refused }), "late");
  assert.equal(state("ACTIVE", { last_payment: { ...paid, time: "2027-02-10T10:00:00Z" }, last_failed_payment: refused }), "active"); // rattrapé
  assert.equal(state("ACTIVE", { outstanding_balance: eur(900) }), "late");
  assert.equal(state("CANCELLED"), "cancelled");
  assert.equal(state("EXPIRED"), "cancelled");
});

test("suspendu : par le média c'est une pause, par PayPal un impayé", () => {
  assert.equal(state("SUSPENDED", { outstanding_balance: eur(900) }), "unpaid");
  assert.equal(state("SUSPENDED", { outstanding_balance: eur(900) }, true), "paused");
  assert.equal(state("SUSPENDED", { last_payment: paid }), "paused");
});

const plan = (offer, vat = null) => planBody({ productId: "PROD-1", name: "Mag · Mensuel", vat, offer: { kind: "month", price_cents: 900, intro_price_cents: null, intro_periods: null, ...offer } });

test("formule : prix, rythme et prix de bienvenue", () => {
  const simple = plan({});
  assert.equal(simple.billing_cycles.length, 1);
  assert.deepEqual(simple.billing_cycles[0], { frequency: { interval_unit: "MONTH", interval_count: 1 }, tenure_type: "REGULAR", sequence: 1, total_cycles: 0, pricing_scheme: { fixed_price: { currency_code: "EUR", value: "9.00" } } });
  assert.deepEqual(plan({ kind: "quarter" }).billing_cycles[0].frequency, { interval_unit: "MONTH", interval_count: 3 });
  assert.deepEqual(plan({ kind: "year" }).billing_cycles[0].frequency, { interval_unit: "YEAR", interval_count: 1 });
  const [intro, regular] = plan({ intro_price_cents: 100, intro_periods: 3 }).billing_cycles;
  assert.equal(intro.tenure_type, "TRIAL");
  assert.equal(intro.total_cycles, 3);
  assert.equal(intro.pricing_scheme.fixed_price.value, "1.00");
  assert.equal(regular.sequence, 2);
  assert.ok(!("pricing_scheme" in plan({ intro_price_cents: 0, intro_periods: 1 }).billing_cycles[0])); // gratuit
});

test("TVA comprise dans le prix", () => {
  assert.deepEqual(plan({}, 210).taxes, { percentage: "2.1", inclusive: true });
  assert.ok(!("taxes" in plan({}, 0)));
  assert.ok(!("taxes" in plan({}, null)));
});

test("le lecteur n'est envoyé que chez PayPal", () => {
  const to = (href) => approveUrl([{ rel: "self", href: "https://api-m.paypal.com/x" }, { rel: "approve", href }]);
  assert.equal(to("https://www.sandbox.paypal.com/a?ba_token=1"), "https://www.sandbox.paypal.com/a?ba_token=1");
  for (const bad of ["http://www.paypal.com/a", "https://paypal.com.evil.fr/a", "https://evilpaypal.com/a", "javascript:alert(1)", ""]) assert.equal(to(bad), null);
  assert.equal(approveUrl(undefined), null);
});

test("montants, mouvements et clés collées", () => {
  assert.equal(centsOf({ currency_code: "EUR", value: "19.99" }), 1999);
  assert.equal(centsOf(undefined), 0);
  assert.deepEqual(["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED", "REVERSED", "DECLINED", "PENDING"].map(paymentStatus), ["paid", "paid", "refunded", "refunded", "failed", null]);
  assert.equal(cleanKey(`  A${"b".repeat(79)}\n`), `A${"b".repeat(79)}`);
  for (const bad of ["", "court", `${"a".repeat(40)} b`, null]) assert.equal(cleanKey(bad), null);
});
