import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { IntlMessageFormat } from "intl-messageformat";

// Un libellé mal formé (balise non échappée, accolade oubliée) s'affiche sous la forme de sa clé dans l'interface.
const flatten = (tree, prefix = "") => Object.entries(tree).flatMap(([k, v]) => (typeof v === "string" ? [[prefix + k, v]] : flatten(v, `${prefix}${k}.`)));

for (const locale of ["en", "fr", "it", "es", "de"]) {
  test(`libellés lisibles : ${locale}`, () => {
    const bad = flatten(JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), "utf8"))).filter(([, v]) => {
      try { new IntlMessageFormat(v, locale); return false; } catch { return true; }
    });
    assert.deepEqual(bad.map(([k]) => k), []);
  });
}
