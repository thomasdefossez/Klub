import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { receiptPdf } from "../src/lib/receipt-pdf.ts";
import { amountInWords, donorOf, parseIssuer, parsePartner, receiptNumber, signatureUrl } from "../src/lib/receipt-rules.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const issuer = { legal_name: "Les Amis du Récit", identifier: "W751234567", address: "1 rue A", postcode: "75001", city: "Paris", object: "Informer", category: "oig", category_detail: "", signer_name: "Rosa", signer_role: "Présidente" };
const parse = (o = {}) => parseIssuer((k) => ({ ...issuer, ...o })[k]);

test("montant en toutes lettres", () => {
  for (const [c, w] of [[100, "un euro"], [2100, "vingt-et-un euros"], [7100, "soixante-et-onze euros"], [8000, "quatre-vingts euros"], [8100, "quatre-vingt-un euros"], [9100, "quatre-vingt-onze euros"], [9900, "quatre-vingt-dix-neuf euros"], [20000, "deux-cents euros"], [25050, "deux-cent-cinquante euros et cinquante centimes"], [100000, "mille euros"], [101, "un euro et un centime"], [50, "cinquante centimes"]]) assert.equal(amountInWords(c), w);
});

test("organisme : SIREN ou RNA valable, décret exigé pour l'utilité publique", () => {
  assert.equal(parse().category_detail, null);
  assert.equal(parse({ identifier: "w75 1234567" }).identifier, "W751234567");
  assert.equal(parse({ identifier: "732 829 320" }).identifier, "732829320");
  assert.equal(parse({ identifier: "732829321" }), "identifier");
  assert.equal(parse({ identifier: "" }), "identifier");
  assert.equal(parse({ postcode: "7500" }), "postcode");
  assert.equal(parse({ category: "rup" }), "category_detail");
});

test("lien de l'organisme habilité : https seulement", () => {
  assert.equal(parsePartner("J'aime l'info", "https://exemple.fr/x").partner_url, "https://exemple.fr/x");
  for (const u of ["http://exemple.fr", "javascript:alert(1)", "https://a:b@exemple.fr", "https://local", "exemple.fr", ""]) assert.equal(parsePartner("X", u), null);
  assert.equal(parsePartner("", "https://exemple.fr"), null);
});

test("signature : le contenu compte, pas le nom", () => {
  assert.match(signatureUrl(PNG), /^data:image\/png;base64,/);
  assert.equal(signatureUrl(Buffer.from("<svg/>")), null);
  assert.equal(signatureUrl(Buffer.alloc(0)), null);
  assert.equal(signatureUrl(Buffer.concat([PNG, Buffer.alloc(200_001)])), null);
});

test("donateur : nom et adresse complets, pays seulement hors de France", () => {
  const a = { line1: "2 rue B", line2: null, postal_code: "69001", city: "Lyon", country: "FR" };
  assert.deepEqual(donorOf(" Léa  Roy ", a), { name: "Léa Roy", address: "2 rue B\n69001 Lyon" });
  assert.equal(donorOf("Léa", { ...a, country: "BE" }).address, "2 rue B\n69001 Lyon\nBelgique");
  assert.equal(donorOf("", a), null);
  assert.equal(donorOf("Léa", { ...a, line1: "" }), null);
  assert.equal(donorOf("Léa", null), null);
});

test("un reçu courant tient sur une page, des textes au maximum passent à la suivante", async () => {
  assert.equal(receiptNumber({ year: 2027, seq: 7 }), "2027-0007");
  const r = { year: 2027, seq: 7, donor_name: "Łukasz Ζ", donor_address: Array(4).fill("x".repeat(120)).join("\n"), amount_cents: 99999, paid_at: "2027-01-01T10:00:00Z", issued_at: "2027-01-01T10:00:00Z", livemode: false, cancelled_at: "2027-01-02T10:00:00Z", replaces: { year: 2027, seq: 6 },
    issuer: { ...issuer, legal_name: "M".repeat(150), address: "M".repeat(150), city: "M".repeat(100), object: "M".repeat(300), category: "other", category_detail: "M".repeat(200), signer_name: "M".repeat(100), signer_role: "M".repeat(100), signature: signatureUrl(PNG) } };
  assert.equal((await PDFDocument.load(await receiptPdf(r))).getPageCount(), 2);
  assert.equal((await PDFDocument.load(await receiptPdf({ ...r, donor_address: "2 rue B\n69001 Lyon", issuer: { ...issuer, signature: signatureUrl(PNG) } }))).getPageCount(), 1);
});
