// Règles de décision sur une adresse (sans réseau). Lancer : npm test
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { checkAddress, judge, postalLine } from "../src/lib/address.ts";

const input = (line1, postcode = "80000", city = "Amiens", country = "FR") => ({ line1, line2: null, postcode, city, country });
const port = { type: "housenumber", score: 0.96, housenumber: "8", name: "8 Boulevard du Port", postcode: "80000", citycode: "80021", city: "Amiens" };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

test("adresse exacte : distribuable et normalisée", () => {
  assert.deepEqual(judge(input("8 bd du port"), [port]), {
    status: "ok", reason: null, std_line1: "8 BOULEVARD DU PORT", std_postcode: "80000", std_city: "AMIENS", insee: "80021", score: 0.96,
  });
});
test("numéros : bis, B et « r » pour rue", () => {
  const bis = { ...port, housenumber: "8bis", name: "8bis Rue du Port" };
  for (const l of ["8 bis rue du port", "8bis rue du port", "8B rue du port", "8 b rue du port", "08 bis, rue du port"]) assert.equal(judge(input(l), [bis]).status, "ok", l);
  assert.equal(judge(input("8 rue du port"), [bis]).reason, "number");
  assert.equal(judge(input("8 r du port"), [{ ...port, name: "8 Rue du Port" }]).status, "ok");
  assert.equal(judge(input("8 bis rue du port"), [port]).reason, "number");
});
test("numéro inconnu : la voie est proposée avec le numéro saisi", () => {
  const r = judge(input("99999 bd du port"), [{ ...port, type: "street", housenumber: undefined, name: "Boulevard du Port" }]);
  assert.deepEqual([r.status, r.reason, r.std_line1], ["review", "number", "99999 BOULEVARD DU PORT"]);
});
test("code postal, ville ou rue qui diffère : à confirmer", () => {
  assert.equal(judge(input("8 bd du port", "80090"), [port]).reason, "postcode");
  assert.equal(judge(input("8 bd du port", "80000", "Lille"), [port]).reason, "city");
  assert.equal(judge(input("8 bd du pot"), [port]).reason, "street");
  assert.equal(judge(input("8 rue du port"), [port]).reason, "street");
});
test("rue abrégée : acceptée même avec un score moyen", () => {
  const r = judge(input("55 r. du fg st honoré"), [{ ...port, score: 0.72, housenumber: "55", name: "55 Rue du Faubourg Saint-Honoré" }]);
  assert.equal(r.status, "ok");
});
test("ville écrite autrement : acceptée", () => {
  const at = (city, found) => judge(input("8 bd du port", "80000", city), [{ ...port, city: found }]).status;
  assert.equal(at("st denis", "Saint-Denis"), "ok");
  assert.equal(at("Paris 11e", "Paris"), "ok");
  assert.equal(at("PARIS CEDEX 03", "Paris"), "ok");
});
test("rien de proche, ou seulement la ville : introuvable", () => {
  assert.equal(judge(input("x"), []).status, "not_found");
  assert.equal(judge(input("zzz"), [{ ...port, score: 0.48 }]).status, "not_found");
  assert.equal(judge(input("zzz"), [{ ...port, type: "municipality", name: "Amiens" }]).status, "not_found");
});
test("ligne postale : 38 caractères, sans accent ni ponctuation", () => {
  assert.equal(postalLine("12, rue de l'Église"), "12 RUE DE L EGLISE");
  assert.ok(postalLine("125 Boulevard du Général Charles de Gaulle").length <= 38);
});
test("service : étranger non envoyé, panne = non vérifiée, seule l'adresse part", async () => {
  let url;
  globalThis.fetch = async (u) => { url = new URL(u); return Response.json({ features: [{ properties: port }] }); };
  assert.equal((await checkAddress(input("1 rue Neuve", "1000", "Bruxelles", "BE"))).reason, "foreign");
  assert.equal(url, undefined);
  assert.equal((await checkAddress(input("8 bd du port"))).status, "ok");
  assert.equal(url.searchParams.get("q"), "8 bd du port 80000 Amiens");
  globalThis.fetch = async () => new Response("", { status: 503 });
  assert.equal((await checkAddress(input("8 bd du port"))).reason, "unavailable");
  globalThis.fetch = async () => { throw new TypeError("réseau"); };
  assert.equal((await checkAddress(input("8 bd du port"))).reason, "unavailable");
});
