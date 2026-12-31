// Visite « Voir comme un lecteur » : dates, montants et formule proposée. Lancer : npm test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addMonths, demoInvoices, demoRecap, demoSub, EXAMPLE_OFFERS, firstPayment, otherOffer } from "../src/lib/reader-demo.ts";

const now = new Date("2027-01-31T10:00:00Z");
const day = (s) => new Date(s * 1000).toISOString().slice(0, 10);
const [month, year] = EXAMPLE_OFFERS;

test("échéance : dernier jour du mois quand il est plus court", () => {
  assert.equal(addMonths(now, 1).toISOString().slice(0, 10), "2027-02-28");
  assert.equal(addMonths(new Date("2026-12-31T10:00:00Z"), 3).toISOString().slice(0, 10), "2027-03-31");
  assert.equal(addMonths(new Date("2028-02-29T10:00:00Z"), 12).toISOString().slice(0, 10), "2029-02-28");
});
test("changement de formule : même règle que la vraie page", () => {
  const paper = { ...year, id: "p", print: true }, link = { ...year, id: "l", link_only: true };
  assert.equal(otherOffer([paper, link, month, year], month).id, year.id);
  assert.equal(otherOffer([paper, link, month], month), null);
  assert.equal(otherOffer([month, year], { ...month, kind: "quarter" }), null);
});
test("passage à l'annuel : payé tout de suite avec Stripe, à l'échéance ailleurs", () => {
  const next = otherOffer(EXAMPLE_OFFERS, month);
  const r = (p) => demoRecap(demoSub(month, p, "active", next, now), month, next, now);
  assert.deepEqual([r("stripe").amountCents, day(r("stripe").next)], [7101, "2028-01-31"]);
  assert.deepEqual([r("stancer").amountCents, day(r("stancer").next)], [7900, "2027-02-28"]);
});
test("abonné d'exemple : résilié, programmé, PayPal sans retour possible", () => {
  const next = otherOffer(EXAMPLE_OFFERS, year);
  assert.equal(demoSub(year, "stripe", "ending", next, now).state, "ending");
  assert.equal(demoSub(year, "paypal", "ending", next, now).resumable, false);
  const planned = demoSub(year, "stripe", "planned", next, now);
  assert.deepEqual([planned.plannedCents, planned.plannedTo, planned.switchable], [799, "month", false]);
  assert.equal(demoSub(month, "stripe", "planned", null, now).plannedCents, null);
});
test("prix de bienvenue : c'est lui qui est payé ; offert, aucune facture", () => {
  const free = { ...month, intro_price_cents: 0, intro_periods: 1 };
  assert.equal(firstPayment({ ...month, intro_price_cents: 100, intro_periods: 3 }), 100);
  assert.deepEqual(demoInvoices(free, "stripe", now), []);
  assert.equal(demoInvoices(month, "paypal", now)[0].pdf, null);
});
test("lecture seule : la page n'importe aucune action et n'écrit rien", () => {
  const page = readFileSync(new URL("../src/app/[locale]/reader/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(page, /lib\/actions|adminClient|<form|\.(insert|update|upsert|delete|rpc)\(/);
});
