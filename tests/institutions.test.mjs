// Règles des licences institutions. Lancer : npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { institutionState, parseDomains } from "../src/lib/institutions-rules.ts";

test("les fins d'e-mail sont lues comme les gens les tapent", () => {
  assert.deepEqual(parseDomains("@Univ-Lacs.fr, lea@etu.univ-lacs.fr ; univ-lacs.fr\n"), ["univ-lacs.fr", "etu.univ-lacs.fr"]);
  for (const bad of ["", " , ", "univ", "univ lacs", "https://univ-lacs.fr/", "univ-lacs.fr, pas bon", "-univ.fr"]) assert.equal(parseDomains(bad), null, bad);
});

test("l'état d'une licence : coupée, puis finie, puis complète, puis à renouveler", () => {
  const i = { cut: false, ends_on: "2027-06-30", seats: 10, readers: 3 };
  const at = (over, day = "2026-12-25") => institutionState({ ...i, ...over }, day);
  assert.equal(at({}), "active");
  assert.equal(at({ seats: null, readers: 5000 }), "active");
  assert.equal(at({ readers: 10 }), "full");
  assert.equal(at({}, "2027-05-01"), "soon");
  assert.equal(at({}, "2027-04-30"), "active");
  assert.equal(at({}, "2027-06-30"), "soon"); // dernier jour : encore ouverte
  assert.equal(at({ readers: 10 }, "2027-07-01"), "ended");
  assert.equal(at({ cut: true }, "2027-07-01"), "cut");
});
