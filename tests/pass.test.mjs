// Pass commun : exemples montrés au média avant son accord. Lancer : npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { passDue, passExamples, passShare } from "../src/lib/pass-rules.ts";

const terms = { price_cents: 1000, commission_bps: 1500, equal_percent: 25 };

test("part : fixe à égalité, le reste selon la lecture ; rien lu, tout à égalité", () => {
  assert.equal(passShare(terms, 2, 3, 4), 688);
  assert.equal(passShare(terms, 2, 0, 5), 125);
  assert.equal(passShare(terms, 4, 0, 0), 250);
  assert.equal(passShare({ ...terms, equal_percent: 0 }, 4, 0, 5), 0);
  assert.equal(passShare({ ...terms, equal_percent: 100 }, 4, 0, 5), 250);
});
test("ce qu'il reste : sans la TVA, puis sans la commission", () => {
  assert.equal(passDue(1000, 210, 1500), 832); // 979 HT - 147
  assert.equal(passDue(1000, 0, 0), 1000);
});
test("exemples : lire ce média rapporte plus que l'ignorer", () => {
  const e = passExamples(terms, 3, 2000);
  assert.ok(e.onlyMe > e.everyone && e.everyone > e.onlyOthers && e.onlyOthers > 0);
});
