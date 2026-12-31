// Nom, couleurs et icône d'un site, lus dans sa page : de quoi montrer un paywall à ses couleurs sans rien demander au prospect.
// Tout ce qui sort d'ici est vérifié (texte court, #RRGGBB, adresse https) : la page lue n'est pas de confiance.
import { contrast } from "./brand.ts";

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", rsquo: "’", laquo: "«", raquo: "»" };
const point = (n: number) => (n > 31 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : " ");
const plain = (s: string) =>
  s
    .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w{2,8}));/gi, (all, hex, dec, name) => (hex ? point(parseInt(hex, 16)) : dec ? point(Number(dec)) : (ENTITIES[name.toLowerCase()] ?? all)))
    .replace(/[\s\u0000-\u001f]+/g, " ")
    .trim();

const quoted = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
  return m ? plain(m[1] ?? m[2] ?? "") : "";
};
const tags = (html: string, name: string) => html.match(new RegExp(`<${name}\\s[^<>]{1,2000}>`, "gi")) ?? [];
function meta(html: string, key: string) {
  const tag = tags(html, "meta").find((t) => [quoted(t, "property"), quoted(t, "name")].some((v) => v.toLowerCase() === key));
  return tag ? quoted(tag, "content") : "";
}

/** Nom du média : celui qu'il se donne, ou son nom de domaine. */
export function siteName(html: string, url: URL): string {
  const host = url.hostname.replace(/^www\./i, "").split(".")[0];
  const found = [meta(html, "og:site_name"), meta(html, "application-name"), meta(html, "apple-mobile-web-app-title")].find((n) => n.length >= 2 && n.length <= 40);
  const name = found ?? host.charAt(0).toUpperCase() + host.slice(1);
  return name.length >= 2 ? name.slice(0, 60) : url.hostname.slice(0, 60);
}

/** Icône du site (celle des téléphones, toujours sur fond plein), en https seulement. */
export function siteIcon(html: string, url: URL): string | null {
  const tag = tags(html, "link").filter((t) => /^apple-touch-icon/i.test(quoted(t, "rel"))).at(-1);
  const href = tag ? quoted(tag, "href") : "";
  if (!href || !URL.canParse(href, url.href)) return null;
  const u = new URL(href, url);
  return u.protocol === "https:" && !u.username && u.href.length <= 2000 ? u.href : null;
}

/** Feuilles de style de la page, dans l'ordre. */
export function styleLinks(html: string, url: URL, max = 3): URL[] {
  return tags(html, "link")
    .filter((t) => /\bstylesheet\b/i.test(quoted(t, "rel")) && !/print/i.test(quoted(t, "media")))
    .map((t) => quoted(t, "href"))
    .filter((h) => h && URL.canParse(h, url.href) && !/fonts\.googleapis|font-?awesome|cookie|consent/i.test(h))
    .slice(0, max)
    .map((h) => new URL(h, url));
}

function hsl(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, l: (max + min) / 2, c: d };
}
const long = (h: string) => (h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h).toUpperCase();
// Une vraie couleur : ni gris, ni presque blanc, ni presque noir.
const vivid = (hex: string) => { const { c, l } = hsl(hex); return c >= 0.25 && l > 0.12 && l < 0.88; };
// Couleurs des boutons de partage : elles sont sur tous les sites, elles ne disent rien de celui-ci.
const SHARED = new Set(["#1877F2", "#3B5998", "#4267B2", "#1DA1F2", "#55ACEE", "#25D366", "#0A66C2", "#0077B5", "#007BB5", "#E60023", "#BD081C", "#FF0000", "#0000FF", "#0000EE", "#C32AA3", "#E1306C", "#FF4500"]);

/** Fond et bouton du paywall : la couleur annoncée par le site, sinon la plus utilisée dans ses styles. */
export function siteColors(html: string, css: string): { primary: string; accent: string } {
  const count = new Map<string, number>();
  for (const [h] of css.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-z_-])/gi)) {
    const hex = long(h);
    if (vivid(hex) && !SHARED.has(hex)) count.set(hex, (count.get(hex) ?? 0) + 1);
  }
  const ranked = [...count].sort((a, b) => b[1] - a[1]).map(([h]) => h);
  const theme = meta(html, "theme-color");
  const said = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.test(theme) ? long(theme) : "";
  const primary = said && vivid(said) ? said : (ranked[0] ?? "#1A1A1A");
  // Le bouton doit se voir sur le fond : une deuxième couleur du site si elle s'en détache, sinon blanc ou noir.
  const base = hsl(primary).h;
  const far = (h: string) => { const d = Math.abs(hsl(h).h - base); return Math.min(d, 360 - d) > 40; };
  const accent = ranked.slice(0, 8).find((h) => h !== primary && far(h) && contrast(h, primary) >= 3);
  return { primary, accent: accent ?? (contrast(primary, "#FFFFFF") >= 3 ? "#FFFFFF" : "#111111") };
}
