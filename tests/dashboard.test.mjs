import test from "node:test";
import assert from "node:assert/strict";
import { bounds, curveDates } from "../src/lib/dashboard.ts";

const day = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].join("-");

test("le mois en cours est comparé au même nombre de jours du mois précédent", () => {
  const b = bounds(new Date(2026, 2, 10, 12));
  assert.equal(day(b.monthStart), "2026-3-1");
  assert.equal(day(b.prevStart), "2026-2-1");
  assert.equal(day(b.prevSame), "2026-2-10");
  // Le 31 mars : février n'a que 28 jours, on s'arrête à sa fin
  assert.equal(day(bounds(new Date(2026, 2, 31, 12)).prevSame), "2026-3-1");
});

test("la courbe va de la fin de cinq mois passés à maintenant", () => {
  assert.deepEqual(curveDates(new Date(2026, 1, 15)).map(day), ["2025-9-30", "2025-10-31", "2025-11-30", "2025-12-31", "2026-1-31", "2026-2-15"]);
});
