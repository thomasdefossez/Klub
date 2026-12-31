// Les expressions ont une longueur limitée : une page piégée (des balises jamais fermées) ne doit pas occuper le serveur.
// À partir de l'adresse d'un site, trouver un vrai article : c'est là que le paywall s'affiche.
const SKIP = /\/(tags?|categor(y|ies|ie)|auteurs?|authors?|autor(es)?|newsletters?|abonn\w*|subscri\w*|login|connexion|account|compte|legal|mentions\w*|cgu|cgv|privacy|cookies?|contact|about|a-propos|qui-sommes-nous|search|recherche|page|podcasts?|videos?|shop|boutique)([/.-]|$)/i;
const FILE = /\.(jpe?g|png|gif|webp|svg|pdf|mp[34]|zip|xml|json|css|js)$/i;

const unescape = (s: string) => s.replace(/&amp;|&#0?38;/g, "&").trim();
const bare = (h: string) => h.toLowerCase().replace(/^www\./, "");
const sameSite = (a: URL, b: URL) => bare(a.hostname) === bare(b.hostname) || a.hostname.endsWith(`.${bare(b.hostname)}`);

export const isHome = (u: URL) => /^\/([a-z]{2}(-[a-z]{2})?\/?|index\.\w+)?$/i.test(u.pathname);

/** La page se déclare elle-même comme un article (Open Graph ou données structurées). */
export const saysArticle = (html: string) =>
  /<meta[^<>]{1,400}og:type["'][^<>]{1,400}["']article["']/i.test(html) || /<meta[^<>]{1,400}["']article["'][^<>]{1,400}og:type/i.test(html) || /"@type"\s{0,9}:\s{0,9}\[?\s{0,9}"(News|Blog|Report|Opinion|Analysis|Review)?(Article|Posting)"/i.test(html);

/** L'adresse ressemble à celle d'un article : un titre en toutes lettres, souvent un numéro ou une date. */
export function looksLikeArticle(u: URL): boolean {
  if (isHome(u) || SKIP.test(u.pathname) || FILE.test(u.pathname)) return false;
  const words = Math.max(...u.pathname.split("/").map((p) => p.split(/[-_]/).filter(Boolean).length));
  return words + (/\d{4}/.test(u.pathname) ? 2 : 0) + (/\.html?$/i.test(u.pathname) ? 1 : 0) >= 5;
}

function resolve(href: string, base: URL): URL | null {
  const h = unescape(href);
  if (!URL.canParse(h, base.href)) return null;
  const u = new URL(h, base);
  u.hash = "";
  return /^https?:$/.test(u.protocol) && sameSite(u, base) ? u : null;
}

/** Premiers liens d'articles de la page, dans l'ordre d'affichage (la une d'abord). */
export function articleLinks(html: string, base: URL, max = 2): URL[] {
  const out = new Map<string, URL>();
  for (const m of html.matchAll(/<a\s[^<>]{0,2000}?href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const u = resolve(m[1] ?? m[2] ?? "", base);
    if (u && u.href !== base.href && looksLikeArticle(u)) out.set(u.href, u);
    if (out.size >= max) break;
  }
  return [...out.values()];
}

/** Flux RSS ou Atom annoncé par la page. */
export function feedLink(html: string, base: URL): URL | null {
  for (const [tag] of html.matchAll(/<link\s[^<>]{1,2000}>/gi)) {
    if (!/application\/(rss|atom)\+xml/i.test(tag) || /comment/i.test(tag)) continue;
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    const u = href ? resolve(href, base) : null;
    if (u) return u;
  }
  return null;
}

export function feedArticles(xml: string, base: URL, max = 2): URL[] {
  const out: URL[] = [];
  const end = Math.max(xml.lastIndexOf("</item>"), xml.lastIndexOf("</entry>"));
  for (const [item] of xml.slice(0, end + 8).matchAll(/<(?:item|entry)[\s>][\s\S]*?<\/(?:item|entry)>/gi)) {
    const link = /<link>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/i.exec(item)?.[1] ?? /<link\s[^>]*href=["']([^"']+)["']/i.exec(item)?.[1];
    const u = link ? resolve(link, base) : null;
    if (u && !isHome(u)) out.push(u);
    if (out.length >= max) break;
  }
  return out;
}
