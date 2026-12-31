// Ce que l'assistant IA sait et peut proposer (sans réseau). Lancer : npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { assistantFacts, cleanAnswer, pickAction } from "../src/lib/assistant-facts.ts";

const at = (d) => Date.parse(d) / 1000;
const sub = (o = {}) => ({
  id: "sub_secret1", provider: "stripe", settle: false, customerId: "cus_secret", state: "active", unpaid: false, resumable: false, interval: "month", amountCents: 990, currency: "eur",
  until: at("2027-01-05T12:00:00Z"), card: { brand: "visa", last4: "4242", month: 3, year: 2027 }, itemId: "si_1", scheduleId: null, plannedCents: null, plannedTo: null, awaiting: false, switchable: true, ...o,
});
const invoice = (o = {}) => ({ id: "in_1", date: at("2026-12-05T12:00:00Z"), amountCents: 990, currency: "eur", paid: true, pdf: "https://pay.stripe.com/a.pdf", payUrl: null, ...o });
const run = (o = {}) => assistantFacts({ subs: [sub()], invoices: [invoice()], offers: new Map([["sub_secret1", { kind: "year", price_cents: 9900 }]]), manualStatus: "active", canContact: true, now: new Date("2026-12-23T23:30:00Z"), ...o });
const ids = (r) => [...r.actions.keys()].sort();

test("abonné actif : données utiles, sans identifiant ni numéro de carte", () => {
  const r = run();
  assert.match(r.facts, /"next_payment_on": "2027-01-05"/);
  assert.match(r.facts, /9\.90 EUR/);
  assert.match(r.facts, /yearly at 99\.00 EUR/);
  assert.match(r.facts, /"today": "2026-12-24"/); // heure de Paris
  assert.doesNotMatch(r.facts, /secret|4242|stripe|https/);
  assert.deepEqual(ids(r), ["cancel_1", "card_1", "contact", "invoice_1", "switch_1"]);
});

test("résilié : revenir en arrière, mais ni nouvelle résiliation ni changement", () => {
  const r = run({ subs: [sub({ state: "ending", resumable: true })] });
  assert.deepEqual(ids(r), ["contact", "invoice_1", "resume_1"]);
  assert.match(r.facts, /"access_until": "2027-01-05"/);
});

test("terminé : se réabonner ; géré hors de la page : contacter l'équipe seulement", () => {
  assert.deepEqual(ids(run({ subs: [sub({ state: "ended" })], invoices: [] })), ["contact", "subscribe"]);
  assert.deepEqual(ids(run({ subs: [], invoices: [] })), ["contact"]);
  assert.deepEqual(ids(run({ subs: [], invoices: [], canContact: false })), []);
});

test("paiement en retard : pas de date trompeuse, facture à régler", () => {
  const r = run({ subs: [sub({ state: "late", unpaid: true })], offers: new Map(), invoices: [invoice({ paid: false, pdf: null, payUrl: "https://invoice.stripe.com/x" })] });
  assert.doesNotMatch(r.facts, /2027-01-05/);
  assert.match(r.facts, /effective immediately/);
  assert.equal(r.actions.get("invoice_1").paid, false);
});

test("l'IA ne peut choisir qu'un bouton de la liste", () => {
  const { actions } = run();
  assert.deepEqual(pickAction(actions, " cancel_1 "), { kind: "cancel", sub: "sub_secret1" });
  for (const bad of ["", "cancel_2", "resume_1", "https://pirate.example", "__proto__", "constructor", null, 1]) assert.equal(pickAction(actions, bad), null);
});

test("réponse en texte brut, bornée", () => {
  assert.equal(cleanAnswer("  **Bonjour**\n\n\n\nà \u202evous\u0007 "), "Bonjour\n\nà vous");
  assert.equal(cleanAnswer("a".repeat(5000)).length, 1500);
});

test("payé par PayPal : ni changement de carte ni retour en arrière, l'échec est expliqué", () => {
  const paypal = (o) => run({ subs: [sub({ provider: "paypal", card: null, ...o })] });
  assert.deepEqual(ids(paypal({})), ["cancel_1", "contact", "invoice_1", "switch_1"]);
  assert.match(paypal({ state: "late", unpaid: true }).facts, /PayPal tries again/);
  assert.match(paypal({ state: "late", unpaid: true, settle: true }).facts, /access is stopped/);
  const planned = run({ subs: [sub({ provider: "paypal", plannedCents: 9900, plannedTo: "year", switchable: false })], offers: new Map() });
  assert.match(planned.facts, /planned_switch_to_yearly_at/);
  assert.ok(!ids(planned).includes("keep_1"));
});

test("payé par Stancer : tout se fait ici, retour au mensuel compris", () => {
  const stancer = (o) => sub({ provider: "stancer", ...o });
  assert.ok(ids(run({ subs: [stancer({})] })).includes("card_1"));
  const late = run({ subs: [stancer({ state: "late", unpaid: true })] });
  assert.match(late.facts, /pay the overdue amount/);
  const planned = run({ subs: [stancer({ plannedCents: 9900, plannedTo: "year", switchable: false })], offers: new Map() });
  assert.match(planned.facts, /keep the current plan/);
  assert.ok(ids(planned).includes("keep_1"));
});
