// Articles offerts, infolettre et provenance. Lancer : npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { csvCell } from "../src/lib/csv.ts";
import { articleKey, decide, monthOf, origin, withGift } from "../src/lib/meter.ts";

const T = "media-1";
const rules = (o = {}) => ({ mode: "metered", free_articles: 2, open_social: false, open_search: false, ...o });
const now = new Date("2026-12-24T12:00:00Z");
const go = (r, v, page, ref, at = now) => decide(T, r, v, { page, ref }, at);

test("compteur : 2 articles, relecture libre, le 3e bloqué, remis à zéro le mois suivant", () => {
  const a = go(rules(), null, "/a");
  const b = go(rules(), a.visitor, "/b");
  assert.deepEqual([a.access, b.access, b.visitor.p.length], [true, true, 2]);
  assert.deepEqual(go(rules(), b.visitor, "/a?utm_source=x"), { access: true, reason: "free" });
  assert.deepEqual(go(rules(), b.visitor, "/c"), { access: false, reason: "limit" });
  assert.equal(go(rules(), b.visitor, "/c", "", new Date("2027-01-02T12:00:00Z")).access, true);
  assert.equal(go(rules({ free_articles: 1 }), b.visitor, "/b").access, false, "quota baissé");
  assert.equal(decide("media-2", rules(), b.visitor, { page: "/c" }, now).visitor.p.length, 1, "cookie d'un autre média ignoré");
});
test("mois : heure de Paris", () => assert.equal(monthOf(new Date("2026-12-31T23:30:00Z")), "2027-01"));
test("infolettre : e-mail d'abord, puis le compteur, et l'e-mail reste acquis le mois suivant", () => {
  const r = rules({ mode: "newsletter" });
  assert.equal(go(r, null, "/a").reason, "email");
  const v = go(r, { t: T, m: "2026-11", p: ["x", "y"], n: 1 }, "/a");
  assert.deepEqual([v.access, v.visitor.n, v.visitor.p.length], [true, 1, 1]);
  assert.equal(go(r, { t: "autre", m: "2026-12", p: [], n: 1 }, "/a").reason, "email");
});
test("strict, ou adresse d'article absente : bloqué", () => {
  assert.deepEqual(go(rules({ mode: "strict" }), null, "/a", "https://t.co/x"), { access: false, reason: "strict" });
  assert.deepEqual(go(rules(), null, undefined), { access: false, reason: "page_missing" });
});
test("provenance : seulement si le média l'a choisi, et sans consommer d'article", () => {
  const r = rules({ mode: "strict", open_social: true });
  assert.deepEqual(go(r, null, "/a", "https://l.facebook.com/l.php?u=1"), { access: true, reason: "social" });
  assert.equal(go(r, null, "/a", "https://www.google.fr/").access, false);
  for (const s of ["t.co", "https://www.linkedin.com/", "android-app://com.linkedin.android/"]) assert.equal(origin(s), "social", s);
  for (const s of ["https://www.google.co.uk/", "https://news.google.com/x", "https://duckduckgo.com/"]) assert.equal(origin(s), "search", s);
  for (const s of ["", null, "https://notfacebook.com/", "https://facebook.com.pirate.fr/", "https://mail.google.com/", "https://google.pirate.fr/", "http://["]) assert.equal(origin(s), null, String(s));
});
test("article : le suivi publicitaire ne compte pas, le numéro d'article si", () => {
  assert.equal(articleKey("/a/?fbclid=1&utm_medium=x"), articleKey("/a"));
  assert.equal(articleKey("/lire?b=2&id=1"), articleKey("/lire?id=1&b=2"));
  assert.notEqual(articleKey("/lire?id=1"), articleKey("/lire?id=2"));
  assert.equal(articleKey("https://x.fr/a"), null);
});
test("CSV : guillemets et formules neutralisés", () => {
  assert.equal(csvCell('a"b'), '"a""b"');
  assert.equal(csvCell("=cmd|x@y.fr"), `"'=cmd|x@y.fr"`);
});

test("article offert par un abonné : celui-là seulement, même en mode strict, puis expire", () => {
  const now = new Date("2026-12-31T10:00:00Z");
  const later = (d) => new Date(now.getTime() + d * 86400_000);
  const strict = { mode: "strict", free_articles: 3, open_social: false, open_search: false };
  const v = withGift("t1", null, articleKey("/budget"), 30, now);
  assert.deepEqual(decide("t1", strict, v, { page: "/budget?utm_source=x" }, now), { access: true, reason: "gift" });
  assert.equal(decide("t1", strict, v, { page: "/budget" }, later(30)).access, true);
  assert.equal(decide("t1", strict, v, { page: "/budget" }, later(31)).access, false);
  assert.equal(decide("t1", strict, v, { page: "/autre" }, now).access, false);
  assert.equal(decide("t2", strict, v, { page: "/budget" }, now).access, false);
  // Le compteur d'articles offerts par le média n'efface pas le cadeau, et le cadeau ne le consomme pas
  const free = decide("t1", { ...strict, mode: "metered" }, v, { page: "/autre" }, now).visitor;
  assert.equal(free.p.length, 1);
  assert.equal(decide("t1", strict, free, { page: "/budget" }, now).reason, "gift");
  // Le cookie reste petit
  let many = v;
  for (let i = 0; i < 30; i++) many = withGift("t1", many, articleKey(`/a${i}`), 30, now);
  assert.equal(many.g.length, 10);
});
