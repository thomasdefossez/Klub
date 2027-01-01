import "server-only";
import { FetchError, fetchPage, parseSite } from "@/lib/safe-fetch";
import { siteStyle, styleLinks, type SiteStyle } from "@/lib/site-brand";

const PAGE_MS = 8_000;
const STYLES_MS = 5_000;

/** Styles d'une page déjà lue : ceux qu'elle contient et ses premières feuilles. */
export async function readCss(html: string, url: URL): Promise<string> {
  const signal = AbortSignal.timeout(STYLES_MS);
  // Une feuille illisible n'empêche rien : on fait avec les autres.
  const sheets = await Promise.all(
    styleLinks(html, url).map((l) => {
      const u = parseSite(l.href);
      return u ? fetchPage(u, signal, /^text\/css/i).then((r) => r.text, () => "") : "";
    }),
  );
  const inline = html.split(/<style\b/i).slice(1).map((s) => s.slice(0, s.search(/<\/style/i)));
  return [...inline, ...sheets].join("\n");
}

/** Style de la page d'un lien collé par un client. Null si elle ne se lit pas ou ne dit rien de ses couleurs. */
export async function readSiteStyle(link: string): Promise<{ host: string; style: SiteStyle } | null> {
  const start = parseSite(link);
  if (!start) return null;
  try {
    const { url, text } = await fetchPage(start, AbortSignal.timeout(PAGE_MS));
    const style = siteStyle(text, await readCss(text, url));
    return style && { host: url.hostname.replace(/^www\./, ""), style };
  } catch (e) {
    if (e instanceof FetchError) return null;
    throw e;
  }
}
