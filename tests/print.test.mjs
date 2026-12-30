import test from "node:test";
import assert from "node:assert/strict";
import { addDays, copyState, sentState, validPause } from "../src/lib/print-rules.ts";

test("vacances : dates acceptées", () => {
  const today = "2027-03-10";
  assert.equal(addDays("2027-02-27", 3), "2027-03-02");
  assert.ok(validPause(today, today, today));
  assert.ok(validPause("2027-07-01", "2027-07-31", today));
  assert.ok(!validPause("2027-07-31", "2027-07-01", today), "fin avant début");
  assert.ok(!validPause("2027-03-09", "2027-03-20", today), "début passé");
  assert.ok(validPause("2027-03-01", "2027-03-20", today, "2027-03-01"), "suspension en cours prolongée");
  assert.ok(!validPause(today, "2028-03-10", today), "trop long");
});

test("numéro : ce que voit l'abonné", () => {
  const c = { id: "x", title: "N", ship_on: "2027-03-10", returned_at: null, reported_at: null, resent: null, carried: false };
  const at = (today, more = {}) => copyState({ ...c, ...more }, today);
  assert.equal(at("2027-03-09"), "planned");
  assert.equal(at("2027-03-16"), "onway");
  assert.equal(at("2027-03-17"), "canReport");
  assert.equal(at("2027-05-09"), "canReport");
  assert.equal(at("2027-05-10"), "sent");
  assert.equal(at("2027-03-10", { carried: true }), "canReport", "porté : dès le jour même");
  assert.equal(at("2027-03-09", { carried: true }), "planned");
  assert.equal(at("2027-03-20", { reported_at: "x" }), "reported");
  assert.equal(at("2027-03-20", { reported_at: "x", resent: true }), "resent");
  assert.equal(at("2027-03-20", { reported_at: "x", resent: false }), "closed");
  assert.equal(at("2027-03-20", { returned_at: "x", reported_at: "x" }), "returned");
});

test("fiche abonné : ce qui reste à traiter passe avant ce qui est réglé", () => {
  const today = "2027-03-10";
  const state = (c) => sentState({ ship_on: "2027-03-01", returned_at: null, reported_at: null, resent: null, missed_at: null, ...c }, today);
  assert.equal(state({}), "sent");
  assert.equal(state({ ship_on: "2027-03-11" }), "planned");
  assert.equal(state({ missed_at: "x" }), "missed");
  assert.equal(state({ missed_at: "x", reported_at: "x" }), "reported");
  assert.equal(state({ missed_at: "x", reported_at: "x", resent: true }), "resent");
  assert.equal(state({ missed_at: "x", reported_at: "x", resent: false }), "missed", "classé sans renvoi : toujours pas livré");
  assert.equal(state({ reported_at: "x", resent: false }), "closed");
  assert.equal(state({ returned_at: "x", reported_at: "x" }), "returned");
});
