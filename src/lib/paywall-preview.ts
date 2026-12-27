import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { articleLinks, feedArticles, feedLink, isHome, looksLikeArticle, saysArticle } from "@/lib/article-finder";
import { FetchError, fetchPage, parseSite } from "@/lib/safe-fetch";

// Aperçu du paywall sur la page d'un média. La page est une copie : ses scripts sont retirés (et interdits par la CSP de la
// réponse), et elle s'affiche dans un cadre isolé, sans accès à Klubo. Le bloc est dessiné par le vrai paywall.js.

const BUDGET_MS = 12_000;

/** Page d'article à montrer pour l'adresse saisie : l'article lui-même, ou le premier trouvé depuis l'accueil. */
export async function findArticle(raw: string): Promise<{ url: URL; html: string }> {
  const start = parseSite(raw);
  if (!start) throw new FetchError("badUrl");
  const signal = AbortSignal.timeout(BUDGET_MS);
  const { url, text: html } = await fetchPage(start, signal);
  const page = { url, html };
  if (!isHome(url) && (saysArticle(html) || looksLikeArticle(url))) return page;

  const links = articleLinks(html, url);
  if (!links.length) {
    const feed = feedLink(html, url);
    if (feed) links.push(...(await fetchPage(feed, signal, /xml|rss|atom/i).then((f) => feedArticles(f.text, url), () => [])));
  }
  for (const l of links) {
    const u = parseSite(l.href);
    const found = u && (await fetchPage(u, signal).catch(() => null));
    if (found) return { url: found.url, html: found.text };
  }
  return page;
}

// Retire ce qui gênerait l'aperçu. Ce n'est pas le verrou de sécurité : c'est la CSP, qui n'exécute que notre script.
function clean(html: string) {
  return html
    .replace(/<!doctype[^>]*>/i, "")
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, "")
    .replace(/<base\b[^>]*>/gi, "")
    .replace(/<link\b[^>]*>/gi, (tag) => tag.replace(/\s(crossorigin|integrity)(\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/gi, ""));
}

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
// Dans une balise <script>, « < » est toujours écrit \u003c : rien ne peut la refermer.
const inScript = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, " ");

// Chemins écrits en entier : la compilation n'embarque que ces deux fichiers.
const bootFile = () => readFile(join(process.cwd(), "src/preview/frame.js"), "utf8");
const paywallFile = () => readFile(join(process.cwd(), "public/paywall.js"), "utf8");

type Frame = { nonce: string; html: string; base?: URL; data: Record<string, unknown> };
async function frame({ nonce, html, base, data }: Frame) {
  const [boot, paywall] = await Promise.all([bootFile(), paywallFile()]);
  return (
    (/^\s*(<!--[\s\S]*?-->\s*)*<!doctype/i.test(html) ? "<!DOCTYPE html>" : "") +
    `<meta charset="utf-8">` +
    (base ? `<base href="${attr(base.href)}">` : "") +
    `<script nonce="${nonce}">${boot.trim()}(${inScript({ ...data, paywall, nonce })});</script>` +
    clean(html)
  );
}

export const sitePreview = (nonce: string, page: { url: URL; html: string }, config: unknown, lang: string) =>
  frame({ nonce, html: page.html, base: page.url, data: { config, lang, url: page.url.href } });

/** Page d'exemple : ce que l'on montre avant qu'une adresse soit saisie, ou quand un site refuse la lecture. */
export const demoPreview = (nonce: string, config: unknown, lang: string, title: string) => {
  const p = (...w: number[]) => `<p>${w.map((n) => `<i style="width:${n}%"></i>`).join("")}</p>`;
  const html = `<!DOCTYPE html><html lang="${lang}"><head><meta name="viewport" content="width=device-width"><style>
body{margin:0;background:#fff;color:#1a1a1a;font:17px/1.6 Georgia,serif}main{max-width:720px;margin:0 auto;padding:36px 24px}
h1{font-size:36px;line-height:1.15;margin:0 0 22px}figure{margin:0 0 26px;height:220px;border-radius:6px;background:linear-gradient(135deg,#d9dde3,#b9c0ca)}
p{margin:0 0 24px}i{display:block;height:11px;margin:0 0 12px;border-radius:6px;background:#d4d7dc}@media(max-width:600px){h1{font-size:28px}figure{height:160px}}
</style></head><body><main><h1>${attr(title)}</h1><figure></figure><article data-klubo-locked>${p(100, 96, 99, 62)}${p(98, 100, 94, 97, 41)}${p(100, 97, 95, 99)}</article></main></body></html>`;
  return frame({ nonce, html, data: { config, lang, demo: true } });
};

/** Page vide qui transmet seulement un problème à l'écran « Paywall ». */
export const issuePage = (nonce: string, issue: string) =>
  `<!DOCTYPE html><meta charset="utf-8"><script nonce="${nonce}">parent.postMessage(${inScript({ from: "klubo-preview", issue })},"*")</script>`;
