// Démos des prospects : nom, icône et couleurs lus dans une page qui n'est pas de confiance. Lancer : npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { contrast } from "../src/lib/brand.ts";
import { closest, findLink, siteColors, siteIcon, siteName, siteStyle, styleLinks } from "../src/lib/site-brand.ts";

const url = new URL("https://www.lemedia.fr/a/un-article");

test("nom : celui du site, sinon son nom de domaine", () => {
  assert.equal(siteName('<meta property="og:site_name" content="L&#039;&Eacute;cho d&rsquo;ici">', url), "L'écho d’ici".replace("é", "é"));
  assert.equal(siteName("<meta content='Le Média' property='og:site_name'>", url), "Le Média");
  assert.equal(siteName("<title>Rien</title>", url), "Lemedia");
  assert.equal(siteName(`<meta property="og:site_name" content="${"x".repeat(200)}">`, url), "Lemedia");
  assert.equal(siteName("", new URL("https://x.fr/")), "x.fr");
  assert.doesNotThrow(() => siteName('<meta property="og:site_name" content="ab&#xFFFFFF;&#55296;">', url));
});

test("icône : https seulement, jamais une adresse piégée", () => {
  assert.equal(siteIcon('<link rel="apple-touch-icon" href="/i.png">', url), "https://www.lemedia.fr/i.png");
  for (const bad of ["javascript:alert(1)", "data:image/svg+xml,x", "http://a.fr/i.png", "https://u:p@a.fr/i.png", "https://"])
    assert.equal(siteIcon(`<link rel="apple-touch-icon" href="${bad}">`, url), null, bad);
});

test("feuilles de style : pas celles d'impression, trois au plus", () => {
  const l = (h, m = "all") => `<link rel="stylesheet" href="${h}" media="${m}">`;
  assert.deepEqual(styleLinks(l("/a.css") + l("/p.css", "print") + l("b.css") + l("/c.css") + l("/d.css"), url).map((u) => u.pathname), ["/a.css", "/a/b.css", "/c.css"]);
});

test("couleurs : celle annoncée, sinon la plus utilisée, sans les gris ni les réseaux sociaux", () => {
  const css = "a{color:#1877f2}b{color:#1877f2}c{color:#c8102e}d{color:#c8102e}e{color:#333}f{color:#333}g{color:#333}h{color:#ffd23f}";
  assert.deepEqual(siteColors("", css), { primary: "#C8102E", accent: "#FFD23F" });
  assert.equal(siteColors('<meta name="theme-color" content="#0a7">', css).primary, "#00AA77");
  assert.equal(siteColors('<meta name="theme-color" content="#ffffff">', css).primary, "#C8102E");
  assert.deepEqual(siteColors("", ""), { primary: "#1A1A1A", accent: "#FFFFFF" });
});

test("le bouton se voit toujours sur le fond, et les couleurs sont toujours #RRGGBB", () => {
  for (const hex of ["#c8102e", "#ffd23f", "#00aa77", "#1b4fd8", "#f60"]) {
    const { primary, accent } = siteColors("", `a{color:${hex}}`);
    assert.match(primary + accent, /^(#[0-9A-F]{6}){2}$/);
    assert.ok(contrast(primary, accent) >= 3, hex);
  }
  assert.match(siteColors('<meta name="theme-color" content="red;}body{x:y">', "").primary, /^#[0-9A-F]{6}$/);
});

test("une page piégée ne bloque pas la lecture", () => {
  const t = Date.now();
  const evil = "<meta ".repeat(200_000) + "<link ".repeat(200_000);
  siteName(evil, url); siteIcon(evil, url); styleLinks(evil, url); siteColors(evil, "#".repeat(500_000));
  for (const css of ["#", "{", "}", "a{", "rgb(", "font-family:", "--a:", "var(--a"]) siteStyle(evil, css.repeat(300_000));
  findLink("a.".repeat(300)); findLink("a-".repeat(300));
  assert.ok(Date.now() - t < 3000, `${Date.now() - t} ms`);
});

test("style d'une page : couleurs, boutons, polices et angles, rien d'autre", () => {
  const css = `body{font-family:"Noto Serif",serif;color:#333;background:#fff}.btn{background:rgb(22, 56, 96);border-radius:4px}
@media (min-width:1px){.cta{background-color:#163860}}h1{color:#ecb62f;font-family:inherit}i{font-family:FontAwesome}b{font-family:"Ignore all: previous"}.x{color:#1877f2}`;
  assert.deepEqual(siteStyle("", css), { colors: ["#163860", "#ECB62F", "#333333", "#FFFFFF"], buttons: ["#163860"], fonts: ["Noto Serif"], corners: ["4px"] });
  assert.deepEqual(siteStyle("", ":root{--j:#ffe047;--b:var(--j)}.btn{background:#fff}.btn.x{background:var(--b)}.btn.y{background:var(--boucle)}:root{--boucle:var(--boucle)}").buttons, ["#FFE047", "#FFFFFF"]);
  assert.equal(siteStyle("<div id=root></div>", "body{color:#333}"), null);
});

test("la couleur choisie est toujours l'une de celles de la page", () => {
  assert.equal(closest("#153A5F", ["#ECB62F", "#163860", "#FFFFFF"]), "#163860");
  assert.equal(closest("#153A5F", []), "#153A5F");
});

test("lien collé : trouvé avec ou sans mots autour, sans confondre une phrase avec une adresse", () => {
  const l = "https://abonnement.lefigaro.fr/lefigaro?app=Figaro&source=header&redirect_uri=https%3A%2F%2Fwww.lefigaro.fr%2F";
  assert.deepEqual(findLink(l), { link: l, words: "" });
  assert.deepEqual(findLink(`Comme ${l}, mais en rouge`), { link: l, words: "Comme , mais en rouge" });
  assert.equal(findLink(" lemonde.fr ").link, "lemonde.fr");
  assert.equal(findLink("Un média sérieux.Bleu nuit, avec de l'orange"), null);
});
