import { getRequestConfig } from "next-intl/server";
import { defaultLocale, isLocale, type Locale } from "./routing";

// Libellés : fichiers messages/*.json comme base, surchargés par la table ui_messages (modifiable sans redéploiement).
// Cache mémoire d'une minute par langue ; si la base ne répond pas, on garde les fichiers.
type Tree = { [k: string]: string | Tree };
const TTL = 60_000;
const cache = new Map<Locale, { at: number; rows: [string, string][] }>();

async function dbRows(locale: Locale): Promise<[string, string][]> {
  const hit = cache.get(locale);
  if (hit && Date.now() - hit.at < TTL) return hit.rows;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return [];
  try {
    const res = await fetch(`${url}/rest/v1/ui_messages?select=key,value&locale=eq.${locale}&limit=5000`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) throw new Error(String(res.status));
    const rows = ((await res.json()) as { key: string; value: string }[]).map((r) => [r.key, r.value] as [string, string]);
    cache.set(locale, { at: Date.now(), rows });
    return rows;
  } catch {
    // Base indisponible : on réessaie dans 10 s, en gardant la dernière version connue si on en a une
    cache.set(locale, { at: Date.now() - TTL + 10_000, rows: hit?.rows ?? [] });
    return hit?.rows ?? [];
  }
}

function merge(base: Tree, rows: [string, string][]): Tree {
  const out: Tree = structuredClone(base);
  for (const [k, v] of rows) {
    const parts = k.split(".");
    let cur: Tree = out;
    let ok = true;
    for (const p of parts.slice(0, -1)) {
      const next = cur[p];
      if (next === undefined) cur[p] = {};
      else if (typeof next === "string") { ok = false; break; }
      cur = cur[p] as Tree;
    }
    const last = parts[parts.length - 1];
    if (ok && typeof cur[last] !== "object") cur[last] = v;
  }
  return out;
}

export default getRequestConfig(async ({ locale: explicit, requestLocale }) => {
  const requested = explicit ?? (await requestLocale);
  const locale = isLocale(requested) ? requested : defaultLocale;
  const base = (await import(`../../messages/${locale}.json`)).default as Tree;
  return { locale, messages: merge(base, await dbRows(locale)) };
});
