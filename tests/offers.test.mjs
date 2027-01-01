import assert from "node:assert/strict";
import { test } from "node:test";
import { introCoupon, offerError, yearlySaving } from "../src/lib/offers.ts";

const draft = (x) => ({ kind: "month", name: "Découverte", price: 799, intro: null, ...x });

test("une offre a un nom, un prix que Stripe accepte et un prix de bienvenue plus bas", () => {
  assert.equal(offerError(draft()), null);
  assert.equal(offerError(draft({ intro: { price: 100, periods: 3 } })), null);
  assert.equal(offerError(draft({ intro: { price: 0, periods: 1 } })), null);
  assert.equal(offerError(draft({ name: "" })), "name");
  for (const price of [null, 0, 49]) assert.equal(offerError(draft({ price })), "price");
  for (const intro of [{ price: null, periods: 1 }, { price: 20, periods: 1 }, { price: 799, periods: 1 }, { price: 100, periods: 4 }, { price: 100, periods: NaN }]) assert.equal(offerError(draft({ intro })), "intro");
  assert.equal(offerError(draft({ kind: "year", intro: { price: 100, periods: 2 } })), "intro");
});

test("le prix de bienvenue devient une remise Stripe de la bonne durée", () => {
  const o = { id: "x", kind: "month", price_cents: 799, intro_price_cents: 100, intro_periods: 1 };
  assert.deepEqual(introCoupon(o), { id: "klubo_x_699_once", amount_off: 699, currency: "eur", duration: "once" });
  assert.deepEqual(introCoupon({ ...o, kind: "quarter", intro_periods: 2 }), { id: "klubo_x_699_6", amount_off: 699, currency: "eur", duration: "repeating", duration_in_months: 6 });
  assert.equal(introCoupon({ ...o, intro_price_cents: null, intro_periods: null }), null);
});

test("l'économie de l'annuel ne compare que ce qui est comparable", () => {
  const m = { kind: "month", price_cents: 799 }, y = { kind: "year", price_cents: 7900 };
  assert.equal(yearlySaving([m, y]), 18);
  assert.equal(yearlySaving([m, m, y]), 0);
  assert.equal(yearlySaving([y]), 0);
  assert.equal(yearlySaving([m, { ...y, price_cents: 12000 }]), 0);
});

test("mises en page : offres de même nom réunies, durées dans l'ordre, sans offre perdue", async () => {
  const { groupOffers, periodsOf } = await import("../src/lib/offers.ts");
  const o = (id, name, kind) => ({ id, name, kind });
  const list = [o(1, "Premium", "year"), o(2, "Essentiel", "month"), o(3, "premium ", "month"), o(4, null, "year"), o(5, "Premium", "month")];
  const g = groupOffers(list);
  assert.deepEqual(g.map((x) => [x.name, x.offers.map((y) => y.id)]), [["Premium", [3, 5, 1]], ["Essentiel", [2]], [null, [4]]]);
  assert.equal(g.flatMap((x) => x.offers).length, list.length);
  assert.deepEqual(periodsOf(list), ["month", "year"]);
  assert.deepEqual(groupOffers([]), []);
});
