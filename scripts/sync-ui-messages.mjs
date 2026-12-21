// Après chaque build de production : ajoute dans la table ui_messages les libellés qui n'y sont pas encore.
// Ajoute les nouvelles clés et met à jour les textes non retouchés ; un libellé modifié dans Supabase n'est jamais écrasé.
// Ne fait jamais échouer le build : sans clé serveur, ou si la base ne répond pas, on garde les fichiers.
import { readFileSync } from "node:fs";

const LOCALES = ["en", "fr", "it", "es", "de"];
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
const isProd = process.env.VERCEL_ENV === "production" || process.env.SYNC_UI_MESSAGES === "1";

function flatten(tree, prefix = "", out = []) {
  for (const [k, v] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.push([path, v]);
    else flatten(v, path, out);
  }
  return out;
}

async function main() {
  if (!isProd) return console.log("[ui_messages] build hors production : synchro ignorée");
  if (!url || !key) return console.log("[ui_messages] clé serveur absente : synchro ignorée");
  const rows = LOCALES.flatMap((locale) =>
    flatten(JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), "utf8"))).map(
      ([k, value]) => ({ key: k, locale, value }),
    ),
  );
  let changed = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const res = await fetch(`${url}/rest/v1/rpc/sync_ui_messages`, {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify({ rows: rows.slice(i, i + 500) }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    changed += Number(await res.json()) || 0;
  }
  console.log(`[ui_messages] ${rows.length} libellés vérifiés, ${changed} ajoutés ou mis à jour`);
}

main().catch((e) => console.warn("[ui_messages] synchro impossible, les fichiers restent utilisés :", e.message));
