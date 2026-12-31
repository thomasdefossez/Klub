// Retenir un abonné qui résilie : quel geste, pour qui, à quelles dates. Lancer : npm test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { stayFor } from "../src/lib/retention-rules.ts";
import { demoSub, EXAMPLE_OFFERS } from "../src/lib/reader-demo.ts";

const now = new Date("2026-12-31T10:00:00Z");
const day = (s) => new Date(s * 1000).toISOString().slice(0, 10);
const [month, year] = EXAMPLE_OFFERS;
const settings = { enabled: true, on_price: "cheaper", on_time: "pause", on_content: "month", on_other: "none", offer_id: "low" };
const low = { id: "low", kind: "month", name: "Essentiel", price_cents: 499, print: false, stripe_price_id: null, stripe_price_cents: null };
const run = (reason, o = {}, provider = "stripe", offer = month) => stayFor({ settings, reason, sub: { ...demoSub(offer, provider, "active", null, now), ...o.sub }, offer: low, paper: false, used: [], now: now.getTime() / 1000, ...o, ...(o.sub && { sub: { ...demoSub(offer, provider, "active", null, now), ...o.sub } }) });

test("chaque raison a son geste, avec des dates justes", () => {
  assert.equal(day(run("content").next), "2027-02-28");
  const pause = run("time");
  assert.equal(day(pause.from), "2027-01-31");
  assert.deepEqual(pause.choices.map((c) => day(c.until)), ["2027-02-28", "2027-03-31", "2027-04-30"]);
  assert.deepEqual([run("price").offer.id, day(run("price").on), run("price").losesPaper], ["low", "2027-01-31", false]);
  assert.equal(run("other"), null);
});
test("offre moins chère : comparée au mois, jamais la sienne, jamais du papier en plus", () => {
  assert.equal(run("price", { offer: { ...low, price_cents: 660 } }, "stripe", year), null); // 79 € par an = 6,58 € par mois
  assert.equal(run("price", { offer: { ...low, price_cents: 650 } }, "stripe", year).kind, "cheaper");
  assert.equal(run("price", { offer: { ...low, price_cents: 7900, kind: "year" } }).kind, "cheaper");
  assert.equal(run("price", { offer: { ...low, id: month.id } }), null);
  assert.equal(run("price", { offer: { ...low, print: true } }), null);
  assert.equal(run("price", { paper: true }).losesPaper, true);
  assert.equal(run("price", { offer: null }), null);
});
test("PayPal : seulement l'offre moins chère ; pause et mois offert : une fois par an", () => {
  assert.equal(run("price", {}, "paypal").kind, "cheaper");
  assert.equal(run("time", {}, "paypal"), null);
  assert.equal(run("content", {}, "paypal"), null);
  assert.equal(run("content", { used: ["month"] }), null);
  assert.equal(run("time", { used: ["month"] }).kind, "pause");
});
test("rien si coupé, déjà en changement, ou période finie", () => {
  assert.equal(run("content", { settings: { ...settings, enabled: false } }), null);
  assert.equal(run("content", { sub: { stayable: false } }), null);
  assert.equal(run("content", { sub: { until: now.getTime() / 1000 - 1 } }), null);
});
test("résilier d'abord : le bouton passe avant la question, et la question se dit facultative", () => {
  const page = readFileSync(new URL("../src/components/ReaderScreens.tsx", import.meta.url), "utf8");
  const recap = page.slice(page.indexOf("export async function CancelRecap"));
  assert.ok(recap.indexOf('"reader.cancelConfirm"') < recap.indexOf("<Stayed"));
  assert.match(page, /reader\.why\.optional/);
});
