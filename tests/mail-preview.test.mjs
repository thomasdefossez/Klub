import assert from "node:assert/strict";
import { test } from "node:test";
import { isSampleKind, withoutLinks } from "../src/lib/mail-kinds.ts";

test("l'aperçu garde le bouton mais ne mène nulle part", () => {
  const html = '<p>Bonjour</p><a href="https://klubo.test/fr/s/x/account" style="color:#fff">Gérer</a>';
  assert.equal(withoutLinks(html), '<p>Bonjour</p><a style="color:#fff">Gérer</a>');
});

test("seuls les e-mails prévus peuvent être demandés", () => {
  assert.ok(isSampleKind("reminder3"));
  for (const v of ["reminder4", "", null, "constructor"]) assert.equal(isSampleKind(v), false);
});
