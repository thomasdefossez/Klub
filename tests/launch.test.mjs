import test from "node:test";
import assert from "node:assert/strict";
import { launchSteps } from "../src/lib/launch-rules.ts";

const none = { payment: false, offer: false, page: false, paywall: false, sold: false };
const all = { payment: true, offer: true, page: true, paywall: true, sold: false };

test("un média neuf voit ses quatre étapes, chacune cochée selon ce qui est fait", () => {
  assert.deepEqual(launchSteps("media", { ...none, offer: true }), [
    { key: "offer", done: true }, { key: "payment", done: false }, { key: "page", done: false }, { key: "paywall", done: false },
  ]);
});

test("la liste disparaît quand tout est coché, ou au premier abonné", () => {
  assert.equal(launchSteps("media", all), null);
  assert.equal(launchSteps("media", { ...none, sold: true }), null);
  assert.equal(launchSteps("media", { ...all, paywall: false })?.length, 4);
});

test("sans articles à réserver, le paywall n'est pas demandé", () => {
  assert.equal(launchSteps("sport", none)?.length, 3);
  assert.equal(launchSteps("sport", { ...all, paywall: false }), null);
});
