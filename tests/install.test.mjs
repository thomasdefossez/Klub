import assert from "node:assert/strict";
import { test } from "node:test";
import { START, installCode, isInstalled, readProgress, seenSince, stepsDone } from "../src/lib/install.ts";

test("progression : un contenu absent, abîmé ou inconnu repart du début", () => {
  for (const raw of ["", "{", "null", "3", '{"step":"zzz","tech":"cobol","link":"oui"}']) assert.deepEqual(readProgress(raw), START);
  assert.deepEqual(readProgress('{"step":"server","tech":"php","link":true}'), { ...START, step: "server", tech: "php", link: true });
});

test("le script et le serveur ne sont faits que si Klubo les a vus", () => {
  const all = { step: "test", tech: "php", link: true, cookies: true, closed: true };
  assert.deepEqual(stepsDone(all, { script: null, server: null }), { site: true, script: false, server: false, link: true, cookies: true, test: true });
  const at = "2027-01-01T10:00:00Z";
  assert.equal(isInstalled({ script: at, server: null }), false);
  assert.equal(isInstalled({ script: at, server: at }), true);
});

test("un appel fait avec une clé remplacée depuis ne compte plus", () => {
  assert.equal(seenSince("2027-01-01T10:00:00Z", "2027-01-01T11:00:00+00:00"), null);
  assert.equal(seenSince("2027-01-01T12:00:00Z", "2027-01-01T11:00:00+00:00"), "2027-01-01T12:00:00Z");
  assert.equal(seenSince("2027-01-01T12:00:00Z", null), null);
  assert.equal(seenSince(null, "2027-01-01T11:00:00Z"), null);
});

test("code à copier : la clé publique dans le script, aucune clé secrète", () => {
  const c = installCode({ base: "https://k.test", siteKey: "pk_abc", locale: "fr", accountUrl: "https://k.test/fr/s/a/account", accountLabel: "Mon abonnement" });
  assert.equal(c.script, '<script src="https://k.test/paywall.js" data-site="pk_abc" data-lang="fr" defer></script>');
  for (const s of Object.values(c.server)) assert.ok(s.includes("https://k.test/api/paywall/access") && s.includes("KLUBO_SECRET_KEY"));
  assert.ok(!JSON.stringify(c).includes("sk_"));
});
