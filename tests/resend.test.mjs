// Règles Resend (sans réseau). Lancer : npm test
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { deliveryOf, sender, validSignature } from "../src/lib/resend-rules.ts";

test("expéditeur : le nom du média ne peut pas changer l'adresse", () => {
  assert.equal(sender("Le Journal, édition du soir", "a@klubo.test"), '"Le Journal, édition du soir" <a@klubo.test>');
  assert.equal(sender('X" <pirate@x.test>\r\nBcc: y', "a@klubo.test"), '"X pirate@x.test Bcc: y" <a@klubo.test>');
  assert.equal(sender(' "" ', "a@klubo.test"), "a@klubo.test");
});

test("signature : juste, récente, et jamais avec un secret vide", () => {
  const key = Buffer.alloc(24, 7), secret = `whsec_${key.toString("base64")}`, raw = '{"type":"email.delivered"}', now = 1_800_000_000_000, t = now / 1000;
  const sign = (at, k = key) => `v1,${createHmac("sha256", k).update(`msg_1.${at}.${raw}`).digest("base64")}`;
  const h = (at, signature = sign(at)) => ({ id: "msg_1", timestamp: String(at), signature });
  assert.ok(validSignature(h(t), raw, secret, now));
  assert.ok(validSignature(h(t, `v1,AAAA ${sign(t)}`), raw, secret, now)); // deux clés pendant un changement de secret
  assert.ok(!validSignature(h(t), raw + " ", secret, now));
  assert.ok(!validSignature(h(t - 301), raw, secret, now));
  assert.ok(!validSignature({ ...h(t), id: "msg_2" }, raw, secret, now));
  assert.ok(!validSignature({ id: null, timestamp: null, signature: null }, raw, secret, now));
  for (const weak of ["", "whsec_", "whsec_AAAA", key.toString("base64")]) assert.ok(!validSignature(h(t, sign(t, Buffer.alloc(0))), raw, weak, now));
});

test("événements : même vocabulaire que Brevo, ni ouverture ni clic", () => {
  const e = (type, data = {}) => ({ type, created_at: "2026-12-30T10:00:00.000Z", data: { tags: { klubo_mail: "id1" }, ...data } });
  const now = Date.parse("2026-12-30T12:00:00Z"), d = (x) => deliveryOf(x, now)?.delivery;
  assert.deepEqual(deliveryOf(e("email.delivered"), now), { id: "id1", delivery: "delivered", at: new Date("2026-12-30T10:00:00Z") });
  assert.equal(d(e("email.bounced", { bounce: { type: "Permanent" } })), "bounced");
  assert.equal(d(e("email.bounced", { bounce: { type: "Temporary" } })), "soft_bounced");
  assert.equal(d(e("email.delivery_delayed")), "soft_bounced");
  assert.equal(d(e("email.failed")), "blocked");
  assert.equal(d(e("email.suppressed")), "blocked");
  assert.equal(d(e("email.complained")), "spam");
  for (const none of [e("email.opened"), e("email.clicked"), e("email.sent"), e("email.delivered", { tags: {} }), { type: "email.delivered" }, null, 3]) assert.equal(deliveryOf(none, now), null);
});
