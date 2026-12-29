// Règles Stancer (sans réseau). Lancer : npm test
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { cardExpired, cardOf, customerBody, dateOf, fullyRefunded, intentOutcome, label, paymentOutcome, payUrl, readKey, sellable, unfinished, validSignature } from "../src/lib/stancer-rules.ts";

test("clé : la privée, et du bon mode", () => {
  const body = "a1B2".repeat(6);
  assert.deepEqual(readKey(` stest_${body} `, false), { key: `stest_${body}` });
  assert.deepEqual(readKey(`sprod_${body}`, true), { key: `sprod_${body}` });
  assert.deepEqual(readKey(`ptest_${body}`, false), { error: "public" });
  assert.deepEqual(readKey(`sprod_${body}`, false), { error: "mode" });
  assert.deepEqual(readKey(`stest_${body}`, true), { error: "mode" });
  for (const bad of ["", "stest_", `stest_${body}:x`, null, 3]) assert.deepEqual(readKey(bad, false), { error: "format" });
});

test("signature : juste, récente, et jamais avec un secret vide", () => {
  const secret = "ab".repeat(32), raw = '{"id":"evt_1"}', now = 1_800_000_000_000, t = now / 1000;
  const sign = (at, key = Buffer.from(secret, "hex")) => `t=${at},v1=${createHmac("sha256", key).update(`${at}.${raw}`).digest("hex")}`;
  assert.ok(validSignature(sign(t), raw, secret, now));
  assert.ok(!validSignature(sign(t), raw + " ", secret, now));
  assert.ok(!validSignature(sign(t - 301), raw, secret, now));
  assert.ok(!validSignature(null, raw, secret, now));
  assert.ok(!validSignature(`t=${t},v1=00`, raw, secret, now));
  for (const weak of ["", "zz".repeat(32), "abc"]) assert.ok(!validSignature(sign(t, Buffer.alloc(0)), raw, weak, now)); // clé HMAC vide : tout le monde saurait signer
});

test("résultats : une carte refusée ne ferme pas la page de paiement", () => {
  assert.equal(intentOutcome({ status: "captured" }, false), "paid");
  assert.equal(intentOutcome({ status: "authorized" }, false), null);
  assert.equal(intentOutcome({ status: "authorized" }, true), "paid"); // carte enregistrée, rien n'est encaissé
  assert.equal(intentOutcome({ status: "require_payment_method" }, false), null);
  assert.ok(unfinished({ status: "require_authentication" }));
  assert.equal(intentOutcome({ status: "canceled" }, false), "failed");
  for (const s of ["to_capture", "capture_sent", "captured", "disputed"]) assert.equal(paymentOutcome(s), "paid");
  for (const s of ["refused", "failed", "expired", "canceled"]) assert.equal(paymentOutcome(s), "failed");
  for (const s of ["authorized", null, undefined, "nouveau"]) assert.equal(paymentOutcome(s), null); // inconnu : on attend, on ne coupe pas
});

test("carte : ce qu'on garde, et son dernier jour", () => {
  const c = { id: "card_1", brand: "visa", last4: "4242", exp_month: 2, exp_year: 2027 };
  assert.deepEqual(cardOf(c), { card: "card_1", label: "visa", last4: "4242", expires: "02/2027" });
  assert.ok(!cardExpired(c, new Date("2027-02-28T22:00:00Z")));
  assert.ok(cardExpired(c, new Date("2027-03-01T00:00:00Z")));
});

test("on n'envoie le lecteur que chez Stancer", () => {
  assert.equal(payUrl("https://payment.stancer.com/test_pi_1", "fr"), "https://payment.stancer.com/test_pi_1?lang=fr");
  for (const bad of ["https://payment.stancer.com.evil.fr/x", "http://payment.stancer.com/x", "javascript:alert(1)", null, ""]) assert.equal(payUrl(bad, "fr"), null);
});

test("dates de Stancer : secondes ou texte", () => {
  const at = "2027-01-05T10:00:00.000Z", now = new Date("2027-02-01T00:00:00Z");
  for (const d of [1799143200, "1799143200", "2027-01-05T10:00:00Z", "2027-01-05T10:00:00+00:00"]) assert.equal(dateOf(d, now), at);
  for (const d of [null, undefined, 0, "bientôt"]) assert.equal(dateOf(d, now), now.toISOString());
});

test("remboursement : en entier seulement", () => {
  assert.ok(fullyRefunded(900, [{ amount: 400 }, { amount: 500, status: "refunded" }]));
  assert.ok(!fullyRefunded(900, [{ amount: 400 }]));
  assert.ok(!fullyRefunded(900, [{ amount: 900, status: "not_honored" }]));
  assert.ok(!fullyRefunded(0, []));
});

test("limites de Stancer : montants, libellé, fiche client", () => {
  assert.ok(sellable({ price_cents: 900, intro_price_cents: 0 }));
  assert.ok(!sellable({ price_cents: 900, intro_price_cents: 10 }));
  assert.ok(!sellable({ price_cents: 49, intro_price_cents: null }));
  assert.equal(label("Le"), "Klubo");
  assert.equal(label("x".repeat(80)).length, 64);
  assert.equal(customerBody({ id: "1", name: "Ana Roy", email: `${"a".repeat(60)}@m.fr` }), null);
  assert.deepEqual(customerBody({ id: "1", name: "Ana Roy", email: "ana@m.fr" }), { email: "ana@m.fr", name: "Ana Roy", external_id: "1" });
});
