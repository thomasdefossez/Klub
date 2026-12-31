import test from "node:test";
import assert from "node:assert/strict";
import { chooseAdvice, expiresBefore, mondayOf, parseExpiry, weeksBefore } from "../src/lib/advice-rules.ts";

const none = new Map();

test("rien à signaler : aucun conseil", () => {
  assert.equal(chooseAdvice([], none, []), null);
  // Un renouvellement dont on ne connaît pas la carte ne prouve rien
  assert.equal(chooseAdvice([{ kind: "renewal", id: "a", cents: 900, stripe: "sub_1", due: "2027-02-10" }], none, []), null);
});

test("une carte vaut jusqu'à la fin de son mois", () => {
  const jan = { month: 1, year: 2027 };
  assert.equal(expiresBefore(jan, "2027-01-31"), false);
  assert.equal(expiresBefore(jan, "2027-02-01"), true);
  assert.equal(expiresBefore({ month: 12, year: 2026 }, "2027-01-02"), true);
  assert.deepEqual(parseExpiry("01/2027"), jan);
  assert.equal(parseExpiry("1/27"), null);
});

test("cartes Stripe et Stancer additionnées, cartes valables laissées de côté", () => {
  const facts = [
    { kind: "renewal", id: "a", cents: 900, stripe: "sub_1", due: "2027-02-10" },
    { kind: "renewal", id: "b", cents: 700, card: "01/2027", due: "2027-02-03" },
    { kind: "renewal", id: "c", cents: 5000, stripe: "sub_3", due: "2027-02-10" },
  ];
  const cards = new Map([["sub_1", { month: 1, year: 2027 }], ["sub_3", { month: 2, year: 2027 }]]);
  assert.deepEqual(chooseAdvice(facts, cards, []), { kind: "cards", amountCents: 1600, ids: ["a", "b"] });
});

test("une seule action : la plus grosse somme, sans répéter les mêmes abonnés", () => {
  const facts = [
    { kind: "unpaid", id: "a", cents: 900 },
    { kind: "leaving", id: "b", cents: 7900 },
    { kind: "leaving", id: "c", cents: 500 },
  ];
  assert.deepEqual(chooseAdvice(facts, none, []), { kind: "leaving", amountCents: 8400, ids: ["b", "c"] });
  const recent = [{ kind: "leaving", subscriber_ids: ["b"] }];
  assert.deepEqual(chooseAdvice(facts, none, recent), { kind: "unpaid", amountCents: 900, ids: ["a"] });
  assert.equal(chooseAdvice(facts, none, [...recent, { kind: "leaving", subscriber_ids: ["c"] }, { kind: "unpaid", subscriber_ids: ["a"] }]), null);
});

test("la semaine commence le lundi, même au changement d'année", () => {
  assert.equal(mondayOf("2027-01-03"), "2026-12-28");
  assert.equal(mondayOf("2027-01-04"), "2027-01-04");
  assert.equal(weeksBefore("2027-01-04", 4), "2026-12-07");
});
