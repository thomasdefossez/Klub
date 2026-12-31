import assert from "node:assert/strict";
import { test } from "node:test";
import { decode, guessMapping, guessOffer, guessOrder, guessState, parseTable, readDate, readRows, valuesOf } from "../src/lib/import-rules.ts";

const col = (n) => `Colonne ${n}`;
const table = (text) => parseTable(text, col);
const enc = new TextEncoder();
const base = { states: {}, offers: {}, order: "dmy", today: "2027-01-15" };

test("séparateurs, guillemets, retours à la ligne et numéros de ligne", () => {
  const t = table('\ufeffE-mail;Nom;Ville\r\na@x.fr;"Dupont; Léa";"Saint\nMalo"\r\n\r\nb@x.fr;"dit ""Bob""";Lyon\r\n');
  assert.deepEqual(t.headers, ["E-mail", "Nom", "Ville"]);
  assert.deepEqual(t.rows, [["a@x.fr", "Dupont; Léa", "Saint\nMalo"], ["b@x.fr", 'dit "Bob"', "Lyon"]]);
  assert.deepEqual(t.lines, [2, 5]);
  assert.deepEqual(table("Email,Name\na@x.fr,Léa").headers, ["Email", "Name"]);
  assert.deepEqual(table("Email\tName\na@x.fr\tLéa").rows, [["a@x.fr", "Léa"]]);
  assert.deepEqual(table("Email\na@x.fr").rows, [["a@x.fr"]]);
});

test("fichier sans titres, vide, Excel, trop long ou mal encodé", () => {
  const t = table("a@x.fr;Léa\nb@x.fr;Bob");
  assert.deepEqual([t.headers, t.rows.length], [["Colonne 1", "Colonne 2"], 2]);
  assert.equal(table("Email;Nom\n"), "empty");
  assert.equal(table(""), "empty");
  assert.equal(table("email\n" + "a@x.fr\n".repeat(20001)), "tooMany");
  assert.equal(decode(new Uint8Array([0x50, 0x4b, 3, 4])), "excel");
  assert.equal(decode(new Uint8Array([0x4c, 0xe9, 0x61])), "Léa"); // Windows-1252
  assert.equal(decode(enc.encode("Léa")), "Léa");
});

test("colonnes reconnues : export français, Stripe, autres langues", () => {
  const names = (h, paper = true) => Object.fromEntries(Object.entries(guessMapping(h, paper)).map(([k, i]) => [k, h[i]]));
  assert.deepEqual(names(["N° client", "Nom", "Prénom", "Adresse e-mail", "Adresse", "Complément d'adresse", "Code postal", "Ville", "Pays", "Formule", "Statut", "Date de début", "Date d'échéance"]), {
    email: "Adresse e-mail", postcode: "Code postal", line2: "Complément d'adresse", first: "Prénom", last: "Nom", end: "Date d'échéance", start: "Date de début", status: "Statut", plan: "Formule", city: "Ville", country: "Pays", line1: "Adresse",
  });
  assert.deepEqual(names(["id", "Customer ID", "Customer Email", "Customer Name", "Plan ID", "Product", "Status", "Created (UTC)", "Start Date (UTC)", "Current Period Start (UTC)", "Current Period End (UTC)", "Trial End (UTC)", "Canceled At (UTC)"], false), {
    email: "Customer Email", name: "Customer Name", end: "Current Period End (UTC)", start: "Start Date (UTC)", status: "Status", plan: "Product",
  });
  assert.deepEqual(names(["Email", "Nome", "Cognome", "Stato", "Scadenza"]), { email: "Email", first: "Nome", last: "Cognome", end: "Scadenza", status: "Stato" });
  assert.deepEqual(names(["E-Mail", "Vorname", "Nachname", "Ablaufdatum"]), { email: "E-Mail", first: "Vorname", last: "Nachname", end: "Ablaufdatum" });
  assert.equal(names(["Email", "Adresse"], false).line1, undefined);
});

test("statuts et formules devinés, sinon laissés au choix", () => {
  const st = { Actif: "active", "En cours": "active", active: "active", trialing: "active", Inactif: "ended", "Résilié": "ended", canceled: "ended", "Expiré": "ended", Suspendu: "paused", past_due: null, "": null };
  for (const [v, want] of Object.entries(st)) assert.equal(guessState(v), want, v);
  const offers = [{ id: "m", kind: "month", label: "Mensuel" }, { id: "y1", kind: "year", label: "Annuel" }, { id: "y2", kind: "year", label: "Annuel soutien" }];
  assert.equal(guessOffer("Abonnement mensuel", offers), "m");
  assert.equal(guessOffer("ANNUEL SOUTIEN", offers), "y2");
  assert.equal(guessOffer("Yearly plan", offers), null); // deux offres annuelles : au média de dire
  assert.equal(guessOffer("", offers), null);
});

test("dates : formats, ordre jour et mois, dates impossibles", () => {
  assert.equal(readDate("15/06/2027", "dmy"), "2027-06-15");
  assert.equal(readDate("06/15/27", "mdy"), "2027-06-15");
  assert.equal(readDate("2027-06-15T10:00:00Z", "dmy"), "2027-06-15");
  assert.equal(readDate("15.6.2027 10:00", "dmy"), "2027-06-15");
  assert.equal(readDate("46553", "dmy"), "2027-06-15");
  assert.equal(readDate("", "dmy"), null);
  for (const bad of ["31/02/2027", "15/06/2027/3", "demain", "0/1/2027"]) assert.equal(readDate(bad, "dmy"), undefined, bad);
  assert.deepEqual(guessOrder(table("d\n05/06/2027\n13/06/2027"), [0]), { order: "dmy", sure: true });
  assert.deepEqual(guessOrder(table("d\n05/06/2027\n06/13/2027"), [0]), { order: "mdy", sure: true });
  assert.deepEqual(guessOrder(table("d\n05/06/2027"), [0]), { order: "dmy", sure: false });
  assert.deepEqual(guessOrder(table("d\n2027-06-05"), [0]), { order: "dmy", sure: true });
});

test("lecture : échéances, terminés, doublons, lignes illisibles", () => {
  const t = table([
    "email;name;statut;fin;debut",
    "Lea@X.fr;Léa du Parc;Actif;15/06/2027;01/03/2019",
    "lea@x.fr;Léa;Actif;15/03/2027;01/03/2019", // doublon : la date la plus tardive est gardée
    "parti@x.fr;Parti;Résilié;01/01/2026;",
    "reste@x.fr;Reste;Résilié;01/09/2027;", // résilié mais payé jusqu'en septembre
    "vieux@x.fr;Vieux;Actif;02/01/2027;", // actif, échéance passée
    "toujours@x.fr;Toujours;Actif;31/12/2099;", // « sans fin »
    "pause@x.fr;Pause;Suspendu;;",
    "teste@x.fr;Test;Interne;;",
    ";Sans;Actif;;",
    "faux;Faux;Actif;;",
    "date@x.fr;Date;Actif;bientôt;",
  ].join("\n"));
  const mapping = guessMapping(t.headers, false);
  const states = Object.fromEntries(valuesOf(t, mapping.status).map((v) => [v.value, guessState(v.value)]));
  states.Interne = "skip";
  const r = readRows(t, { ...base, mapping, states });
  assert.deepEqual(r.open.map((x) => [x.email, x.status, x.end]), [["lea@x.fr", "active", "2027-06-15"], ["reste@x.fr", "active", "2027-09-01"], ["toujours@x.fr", "active", null], ["pause@x.fr", "paused", null]]);
  assert.deepEqual([r.open[0].first, r.open[0].last, r.open[0].start], ["Léa", "du Parc", "2019-03-01"]);
  assert.deepEqual(r.ended.map((x) => x.email), ["parti@x.fr", "vieux@x.fr"]);
  assert.deepEqual([r.late, r.leaving, r.skipped, r.duplicates, r.noEnd, r.noStart], [1, 1, 1, 1, 2, 3]);
  assert.deepEqual(r.problems, [{ line: 10, problem: "noEmail", value: "" }, { line: 11, problem: "badEmail", value: "faux" }, { line: 12, problem: "badEnd", value: "bientôt" }]);
});

test("un statut non choisi, ou au nom piégé, ne reprend personne", () => {
  const t = table("email;statut\na@x.fr;constructor\nb@x.fr;__proto__");
  const r = readRows(t, { ...base, mapping: { email: 0, status: 1 }, states: {} });
  assert.deepEqual([r.open.length, r.skipped], [0, 2]);
});

test("adresses : zéro retiré par Excel, pays, adresse incomplète", () => {
  const t = table("email;adresse;cp;ville;pays\na@x.fr;1 rue Haute;1000;Bourg;\nb@x.fr;2 Hofweg;3011;Berne;Suisse\nc@x.fr;3 rue;75001;;France\nd@x.fr;4 rue;75001;Paris;Atlantide");
  const r = readRows(t, { ...base, mapping: guessMapping(t.headers, true) });
  assert.deepEqual(r.open.map((x) => [x.postcode, x.country]), [["01000", "FR"], ["3011", "CH"], [undefined, undefined], [undefined, undefined]]);
  assert.equal(r.noAddress, 2);
});
