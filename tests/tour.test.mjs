import test from "node:test";
import assert from "node:assert/strict";
import { lengthOf, metres, outline, shortTour } from "../src/lib/tour.ts";

// Points au hasard, toujours les mêmes, autour d'Amiens
function points(n, seed = 7) {
  let s = seed;
  const r = () => (s = (s * 48271) % 2147483647) / 2147483647;
  return Array.from({ length: n }, () => [2.28 + r() * 0.04, 49.88 + r() * 0.03]);
}
const len = (p, t, depot) => lengthOf([...(depot ? [depot] : []), ...t.map((i) => p[i])]);
const complete = (t, n) => assert.deepEqual([...t].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i));
function* orders(list) {
  if (list.length < 2) yield list;
  for (let i = 0; i < list.length; i++) for (const rest of list.length > 1 ? orders(list.filter((_, k) => k !== i)) : []) yield [list[i], ...rest];
}

test("mètres à vol d'oiseau", () => {
  assert.ok(Math.abs(metres([2.3, 49.9], [2.3, 49.91]) - 1112) < 2);
  assert.ok(Math.abs(metres([2.3, 49.9], [2.31, 49.9]) - 716) < 2);
});

test("petites tournées : au plus près de la meilleure possible", () => {
  for (let seed = 1; seed <= 12; seed++) {
    const p = points(7, seed * 991), depot = seed % 2 ? [2.29, 49.89] : null;
    const best = Math.min(...[...orders([0, 1, 2, 3, 4, 5, 6])].map((t) => len(p, t, depot)));
    const t = shortTour(p, depot);
    complete(t, 7);
    assert.ok(len(p, t, depot) <= best * 1.05, `${seed} : ${len(p, t, depot)} / ${best}`);
  }
});

test("jamais plus long que l'ordre actuel, personne d'oublié", () => {
  for (const n of [0, 1, 2, 3, 25, 90]) {
    const p = points(n, 40 + n);
    for (const depot of [null, [2.3, 49.89]]) {
      const t = shortTour(p, depot);
      complete(t, n);
      const now = p.map((_, i) => i);
      assert.ok(len(p, t, depot) <= len(p, now, depot) + 0.1);
      const again = shortTour(t.map((i) => p[i]), depot);
      assert.ok(len(t.map((i) => p[i]), again, depot) <= len(p, t, depot) + 0.1);
    }
  }
});

test("même immeuble : les voisins restent ensemble", () => {
  const [a, b, c] = points(3);
  const t = shortTour([a, b, a, c, a], a);
  assert.deepEqual([...t.slice(0, 3)].sort(), [0, 2, 4]);
});

test("une tournée de 600 abonnés se calcule en quelques secondes", () => {
  const p = points(600), at = Date.now();
  complete(shortTour(p, [2.3, 49.89]), 600);
  assert.ok(Date.now() - at < 8000, `${Date.now() - at} ms`);
});

test("contour d'un secteur", () => {
  assert.equal(outline([[0, 0], [2, 0], [1, 1], [2, 2], [0, 2]]).length, 4);
});
