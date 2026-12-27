import test from "node:test";
import assert from "node:assert/strict";
import { parsePostcodes, parseRate, pickMonth, shiftMonth } from "../src/lib/delivery-rules.ts";

test("codes postaux tapés librement", () => {
  assert.deepEqual(parsePostcodes(" 80090, 80000;80000\n01000 "), ["01000", "80000", "80090"]);
  assert.deepEqual(parsePostcodes(""), []);
  assert.equal(parsePostcodes("8000"), null);
  assert.equal(parsePostcodes("80000, Amiens"), null);
  assert.equal(parsePostcodes(Array.from({ length: 61 }, (_, i) => String(10000 + i)).join(" ")), null);
});

test("tarif par exemplaire, au millième d'euro", () => {
  assert.equal(parseRate("0,185"), 185);
  assert.equal(parseRate("1.1"), 1100);
  assert.equal(parseRate(" "), 0);
  assert.equal(parseRate("100"), 100000);
  for (const bad of ["0,1855", "100,01", "-1", "abc", "1 000"]) assert.equal(parseRate(bad), null, bad);
});

test("mois du relevé", () => {
  const today = "2027-01-15";
  assert.equal(pickMonth("2026-12", today), "2026-12-01");
  for (const bad of [undefined, "2026-13", "x", "2099-01"]) assert.equal(pickMonth(bad, today), "2027-01-01");
  assert.equal(shiftMonth("2027-01-01", -1), "2026-12-01");
  assert.equal(shiftMonth("2026-12-01", 1), "2027-01-01");
});
