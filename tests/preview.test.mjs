// Aperçu du paywall : adresses refusées (réseau interne) et choix de l'article. Lancer : npm test
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import http from "node:http";
import { afterEach, test } from "node:test";
import { gzipSync } from "node:zlib";
import { articleLinks, feedArticles, feedLink, looksLikeArticle, saysArticle } from "../src/lib/article-finder.ts";
import { fetchPage, isPublicIp, parseSite } from "../src/lib/safe-fetch.ts";

const realLookup = dns.lookup;
const realRequest = http.request;
afterEach(() => { dns.lookup = realLookup; http.request = realRequest; });
const u = (s) => new URL(s);
const signal = () => AbortSignal.timeout(3000);

test("adresse saisie : https ajouté, écritures détournées et noms internes refusés", () => {
  assert.equal(parseSite(" www.lemedia.fr ")?.href, "https://www.lemedia.fr/");
  assert.equal(parseSite("http://lemedia.fr/a?b=1#c")?.href, "http://lemedia.fr/a?b=1");
  for (const bad of ["", "lemedia", "localhost", "127.0.0.1", "http://2130706433", "http://0x7f.1", "http://127.1", "http://[::1]/", "http://[::ffff:10.0.0.1]/", "http://169.254.169.254/latest/meta-data", "https://lemedia.fr:8443", "https://moi:secret@lemedia.fr", "file:///etc/passwd", "ftp://lemedia.fr", "javascript:alert(1)", "data:text/html,x", "http://base.internal", "http://a.localhost", "http://db.internal./"])
    assert.equal(parseSite(bad), null, bad);
});
test("adresses IP : seules les publiques passent", () => {
  for (const ip of ["93.184.215.14", "8.8.8.8", "172.32.0.1", "100.128.0.1"]) assert.ok(isPublicIp(ip), ip);
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::ffff:8.8.8.8", "2606:4700::1", "x"]) assert.ok(!isPublicIp(ip), ip);
});

// Faux site : le DNS répond ce que l'on veut, et la connexion est renvoyée vers un serveur local.
async function site(ips, handler, run) {
  const seen = [];
  const server = http.createServer(handler).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  dns.lookup = async (h) => (ips[h] ?? []).map((address) => ({ address, family: 4 }));
  http.request = (o, cb) => { seen.push(o.host); return realRequest({ ...o, host: "127.0.0.1", port: server.address().port }, cb); };
  try { await run(seen); } finally { server.closeAllConnections(); server.close(); }
}
const PUB = "93.184.215.14";
const issue = (i) => (e) => e.issue === i;
const html = (res, body, head = {}) => { res.writeHead(200, { "Content-Type": "text/html", ...head }); res.end(body); };

test("domaine qui pointe vers le réseau interne : aucune connexion", () =>
  site({ "a.fr": ["10.0.0.5"], "b.fr": [PUB, "127.0.0.1"] }, (_, res) => html(res, "secret"), async (seen) => {
    await assert.rejects(fetchPage(u("http://a.fr/"), signal()), issue("badUrl"));
    await assert.rejects(fetchPage(u("http://b.fr/"), signal()), issue("badUrl"));
    await assert.rejects(fetchPage(u("http://inconnu.fr/"), signal()), issue("badUrl"));
    assert.deepEqual(seen, []);
  }));
test("redirection : revérifiée à chaque étape, sur l'adresse IP contrôlée", () =>
  site({ "a.fr": [PUB], "interne.fr": ["192.168.0.1"] }, (req, res) => {
    if (req.url === "/ok") return html(res, `bonjour ${req.headers.host}`);
    const to = { "/": "/ok", "/ip": "http://169.254.169.254/", "/dns": "http://interne.fr/", "/boucle": "/boucle" }[req.url];
    res.writeHead(302, { Location: to }).end();
  }, async (seen) => {
    const r = await fetchPage(u("http://a.fr/"), signal());
    assert.deepEqual([r.url.href, r.text], ["http://a.fr/ok", "bonjour a.fr"]);
    assert.deepEqual(seen, [PUB, PUB]);
    await assert.rejects(fetchPage(u("http://a.fr/ip"), signal()), issue("badUrl"));
    await assert.rejects(fetchPage(u("http://a.fr/dns"), signal()), issue("badUrl"));
    await assert.rejects(fetchPage(u("http://a.fr/boucle"), signal()), issue("refused"));
    assert.ok(seen.every((h) => h === PUB));
  }));
test("réponses : bombe gzip, fichier, refus, lenteur, accents", () =>
  site({ "a.fr": [PUB] }, (req, res) => {
    if (req.url === "/bombe") return html(res, gzipSync(Buffer.alloc(20e6)), { "Content-Encoding": "gzip" });
    if (req.url === "/pdf") return html(res, "x", { "Content-Type": "application/pdf" });
    if (req.url === "/403") return res.writeHead(403).end();
    if (req.url === "/latin") return html(res, Buffer.from("été", "latin1"), { "Content-Type": "text/html; charset=iso-8859-1" });
  }, async () => {
    const get = (p, s = signal()) => fetchPage(u(`http://a.fr${p}`), s);
    await assert.rejects(get("/bombe"), issue("tooBig"));
    await assert.rejects(get("/pdf"), issue("notPage"));
    await assert.rejects(get("/403"), issue("refused"));
    await assert.rejects(get("/lent", AbortSignal.timeout(100)), issue("timeout"));
    assert.equal((await get("/latin")).text, "été");
  }));

test("reconnaître un article", () => {
  for (const a of ["https://m.fr/politique/le-budget-vote-dans-la-nuit-123456.html", "https://m.fr/2026/12/24/une-longue-nuit", "https://m.fr/pourquoi-les-villes-changent-de-visage"]) assert.ok(looksLikeArticle(u(a)), a);
  for (const a of ["https://m.fr/", "https://m.fr/fr/", "https://m.fr/politique", "https://m.fr/tag/le-budget-de-la-france-2026", "https://m.fr/mentions-legales", "https://m.fr/une/photo-de-la-nuit-du-24-2026.jpg"]) assert.ok(!looksLikeArticle(u(a)), a);
  assert.ok(saysArticle('<meta property="og:type" content="article">'));
  assert.ok(saysArticle('{"@type":"NewsArticle"}'));
  assert.ok(!saysArticle('<meta property="og:type" content="website">'));
});
test("depuis l'accueil : premier article du même site, ou le flux RSS", () => {
  const page = `<a href="/politique">P</a><a class="x" href='https://autre.fr/un-tres-long-titre-d-article-ici'>pub</a><a href="/un-tres-long-titre-d-article-ici?a=1&amp;b=2#c">A</a><link rel="alternate" type="application/rss+xml" href="/feed">`;
  assert.deepEqual(articleLinks(page, u("https://www.m.fr/")).map(String), ["https://www.m.fr/un-tres-long-titre-d-article-ici?a=1&b=2"]);
  assert.equal(feedLink(page, u("https://m.fr/")).href, "https://m.fr/feed");
  assert.deepEqual(feedArticles(`<rss><channel><link>https://m.fr/</link><item><title>x</title><link><![CDATA[https://m.fr/a]]></link></item></channel></rss>`, u("https://m.fr/")).map(String), ["https://m.fr/a"]);
  assert.deepEqual(feedArticles(`<feed><entry><link rel="alternate" href="https://m.fr/b"/></entry></feed>`, u("https://m.fr/")).map(String), ["https://m.fr/b"]);
});

test("pages piégées : aucune lecture ne dure", () => {
  const base = u("https://lemedia.fr/");
  const t = Date.now();
  for (const evil of ["<meta ".repeat(500_000), "<a ".repeat(900_000), "<link ".repeat(500_000), "<item>".repeat(500_000), '"@type":' + " ".repeat(2_900_000), "<meta " + "og:type\" ".repeat(300_000), "<a " + "href=".repeat(500_000)]) {
    saysArticle(evil); articleLinks(evil, base); feedLink(evil, base); feedArticles(evil, base);
  }
  assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms`);
});
