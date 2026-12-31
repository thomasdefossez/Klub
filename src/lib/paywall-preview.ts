import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { articleLinks, feedArticles, feedLink, isHome, looksLikeArticle, saysArticle } from "@/lib/article-finder";
import { FetchError, fetchPage, parseSite } from "@/lib/safe-fetch";

// Aperçu du paywall sur la page d'un média. La page est une copie : ses scripts sont retirés (et interdits par la CSP de la
// réponse), et elle s'affiche dans un cadre isolé, sans accès à Klubo. Le bloc est dessiné par le vrai paywall.js.

const BUDGET_MS = 12_000;

// Contenu venu d'un autre site : origine isolée (sandbox sans allow-same-origin), aucun script sauf le nôtre, aucun envoi.
// « forms » : le formulaire de connexion du paywall répond, mais form-action interdit toujours l'envoi.
const csp = (nonce: string, forms: boolean) =>
  [
    `sandbox allow-scripts${forms ? " allow-forms" : ""}`,
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src https: 'unsafe-inline'",
    "img-src https: data:",
    "font-src https: data:",
    "form-action 'none'",
    "frame-ancestors 'self'",
    "upgrade-insecure-requests",
  ].join("; ");

/** Uniquement dans un cadre d'une page de Klubo : l'adresse seule n'affiche jamais un autre site sous le nom de Klubo. */
export const inOwnFrame = (h: Headers) => h.get("sec-fetch-dest") === "iframe" && h.get("sec-fetch-site") === "same-origin";
export const previewResponse = (nonce: string, html: string, forms = false) =>
  new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": csp(nonce, forms), "Cache-Control": "private, no-store" } });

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

// Une page piégée ne doit pas occuper le serveur : chaque expression ci-dessous lit la page une seule fois.
const hasDoctype = (html: string) => /<!doctype/i.test(html.slice(0, 2000));
function dropScripts(html: string) {
  const open = /<script\b/gi, close = /<\/script\s*>/gi;
  let out = "", at = 0;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    out += html.slice(at, m.index);
    close.lastIndex = m.index;
    if (!close.exec(html)) return out; // jamais refermé : pour un navigateur aussi, tout le reste est du script
    open.lastIndex = at = close.lastIndex;
  }
  return out + html.slice(at);
}

// Retire ce qui gênerait l'aperçu. Ce n'est pas le verrou de sécurité : c'est la CSP, qui n'exécute que notre script.
function clean(html: string) {
  return dropScripts(html.slice(0, html.lastIndexOf(">") + 1))
    .replace(/<!doctype[^>]*>/i, "")
    .replace(/<meta\b[^>]*>/gi, (tag) => (/http-equiv/i.test(tag) ? "" : tag))
    .replace(/<base\b[^>]*>/gi, "")
    .replace(/<link\b[^>]*>/gi, (tag) => tag.replace(/\s(crossorigin|integrity)(\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/gi, ""));
}

/** Copie d'une page à garder : sans ses scripts, et sans le caractère nul que la base refuse. */
export const snapshot = (html: string) => ((hasDoctype(html) ? "<!DOCTYPE html>" : "") + clean(html)).replace(/\u0000/g, "");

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
    (hasDoctype(html) ? "<!DOCTYPE html>" : "") +
    `<meta charset="utf-8">` +
    (base ? `<base href="${attr(base.href)}">` : "") +
    `<script nonce="${nonce}">${boot.trim()}(${inScript({ ...data, paywall, nonce })});</script>` +
    clean(html)
  );
}

export const sitePreview = (nonce: string, page: { url: URL; html: string }, config: unknown, lang: string) =>
  frame({ nonce, html: page.html, base: page.url, data: { config, lang, url: page.url.href } });

export type DemoPage = { site: string; sections: string[]; subscribe: string; kicker: string; title: string; lead: string; body: string[]; more: string; others: string[] };

// Dessin de l'article d'exemple : un fleuve, un ponton, des collines. Aucune image à charger, aucun droit à demander.
const SCENE = `<svg viewBox="0 0 800 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path fill="#F6D9B8" d="M0 0h800v300H0z"/><circle cx="600" cy="92" r="40" fill="#FFF3DC"/><path fill="#B9C6B4" d="M0 150q130-78 270-22t260-16 270 24v80H0z"/><path fill="#8FA68F" d="M0 172q160-50 330-8t470-10v60H0z"/><path fill="#5E8FA3" d="M0 188h800v112H0z"/><g fill="none" stroke="#8DB6C4" stroke-width="4" stroke-linecap="round"><path d="M60 218h90M230 244h130M520 214h110M650 256h90M420 280h100M90 276h70"/></g><path fill="#7A5A41" d="M0 236h250v14H0zM30 250h10v50H30zM120 250h10v50h-10zM210 250h10v50h-10z"/><g fill="#2F3E46"><circle cx="150" cy="184" r="9"/><path d="M141 195h18v41h-18z"/><circle cx="190" cy="190" r="8"/><path d="M182 200h16v36h-16zM440 228a9 9 0 0 1 18 0zM572 246a9 9 0 0 1 18 0z"/></g></svg>`;

/** Site d'exemple au nom du média, avec un article inventé : avant qu'une adresse soit saisie, ou quand un site refuse la lecture. */
export const demoPreview = (nonce: string, config: unknown, lang: string, d: DemoPage) => {
  const all = (items: string[], tag: string) => items.map((x) => `<${tag}>${attr(x)}</${tag}>`).join("");
  const html = `<!DOCTYPE html><html lang="${lang}"><head><meta name="viewport" content="width=device-width"><title>${attr(d.title)}</title><style>
*{box-sizing:border-box}body{margin:0;background:#fff;color:#1a1a1a;font:18px/1.65 Georgia,serif}
header{position:sticky;top:0;z-index:1;background:#fff;border-bottom:1px solid #1a1a1a}.top{position:relative;max-width:1120px;margin:0 auto;padding:14px 24px;text-align:center;font-size:34px;line-height:1.15;font-weight:700;overflow-wrap:anywhere}
.top b{position:absolute;right:24px;top:50%;transform:translateY(-50%);padding:9px 16px;background:#1a1a1a;color:#fff;font:700 14px/1.2 system-ui,sans-serif}
nav{display:flex;justify-content:center;gap:32px;padding:11px 24px;border-top:1px solid #ddd;font:600 14px/1.3 system-ui,sans-serif;white-space:nowrap;overflow:hidden}
.cols{display:grid;grid-template-columns:minmax(0,720px) 280px;gap:64px;justify-content:center;padding:30px 24px 60px}
small{font:700 13px/1 system-ui,sans-serif;color:#a3341f;text-transform:uppercase;letter-spacing:.06em}
h1{font-size:40px;line-height:1.14;margin:10px 0 14px}.lead{font-size:20px;line-height:1.5;color:#444;margin:0 0 22px}svg{display:block;width:100%;height:190px;margin:0 0 26px}p{margin:0 0 22px}
aside{position:sticky;top:136px;border-top:3px solid #1a1a1a;align-self:start;padding-top:14px}aside strong{font:700 15px/1.3 system-ui,sans-serif}aside p{margin:0;padding:14px 0;border-bottom:1px solid #ddd;font-size:17px;line-height:1.35}
@media(max-width:760px){.top{padding:14px 18px;font-size:26px}.top b{display:none}nav{justify-content:flex-start;gap:22px;padding:10px 18px}.cols{display:block;padding:22px 18px 40px}h1{font-size:29px}.lead{font-size:18px}svg{height:150px}aside{position:static;margin-top:36px}}
</style></head><body><header><div class="top">${attr(d.site)}<b>${attr(d.subscribe)}</b></div><nav>${all(d.sections, "span")}</nav></header>
<div class="cols"><main><small>${attr(d.kicker)}</small><h1>${attr(d.title)}</h1><div class="lead">${attr(d.lead)}</div>${SCENE}<article data-klubo-locked>${all(d.body, "p")}</article></main>
<aside><strong>${attr(d.more)}</strong>${all(d.others, "p")}</aside></div></body></html>`;
  return frame({ nonce, html, data: { config, lang, demo: true } });
};

/** Page vide qui transmet seulement un problème à l'écran « Paywall ». */
export const issuePage = (nonce: string, issue: string) =>
  `<!DOCTYPE html><meta charset="utf-8"><script nonce="${nonce}">parent.postMessage(${inScript({ from: "klubo-preview", issue })},"*")</script>`;
