// D'où vient un lecteur, et avec quoi il lit. Règles pures : le serveur range à l'écriture, la fiche nomme à l'affichage.

// Domaines d'un même service -> un seul domaine. Les applis Android envoient « android-app://com.linkedin.android ».
const BRANDS: [string, string, RegExp][] = [
  ["google.com", "Google", /^google\.[a-z]{2,3}(\.[a-z]{2})?$|^com\.google\.android\.googlequicksearchbox$/],
  ["news.google.com", "Google Actualités", /^news\.google\.com$|^com\.google\.android\.apps\.magazines$/],
  ["linkedin.com", "LinkedIn", /(^|\.)linkedin\.com$|^lnkd\.in$|^com\.linkedin\.android$/],
  ["instagram.com", "Instagram", /(^|\.)instagram\.com$|^com\.instagram\.android$/],
  ["facebook.com", "Facebook", /(^|\.)(facebook\.com|fb\.com|fb\.me)$|^com\.facebook\.katana$/],
  ["x.com", "X", /^(mobile\.)?(x|twitter)\.com$|^t\.co$|^com\.twitter\.android$/],
  ["youtube.com", "YouTube", /(^|\.)youtube\.com$|^youtu\.be$/],
  ["bing.com", "Bing", /(^|\.)bing\.com$/],
  ["duckduckgo.com", "DuckDuckGo", /^duckduckgo\.com$/],
  ["chatgpt.com", "ChatGPT", /^chatgpt\.com$|^chat\.openai\.com$/],
];

/** Domaine d'origine (ou utm_source : « linkedin », « newsletter »), jamais l'adresse complète. */
export function cleanSource(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const h = raw.trim().toLowerCase().replace(/^www\./, "");
  if (h.length > 100 || !/^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(h) || /\d{6}/.test(h)) return null; // une longue suite de chiffres peut être un numéro de personne
  return BRANDS.find(([domain, name, re]) => re.test(h) || h === name.toLowerCase() || `${h}.com` === domain)?.[0] ?? h;
}

/** Nom lisible d'une origine enregistrée. Les anciennes lignes (« google.fr ») sont rangées ici aussi. */
export function sourceName(source: string): string {
  const s = cleanSource(source) ?? source;
  return BRANDS.find(([domain]) => domain === s)?.[1] ?? s;
}

export type Device = "mobile" | "tablet" | "desktop";
export type Agent = { device: Device | null; browser: string | null; app: string | null };

// L'ordre compte : Edge et Opera se disent aussi « Chrome », et Chrome se dit aussi « Safari ».
const BROWSERS: [string, RegExp][] = [
  ["Instagram", /\bInstagram\b/],
  ["LinkedIn", /\bLinkedInApp\b/],
  ["Facebook", /\bFB(AN|AV|_IAB)\b/],
  ["Edge", /\bEdg(e|A|iOS)?\//],
  ["Opera", /\b(OPR|OPT|Opera)\b/],
  ["Samsung Internet", /\bSamsungBrowser\//],
  ["Firefox", /\b(Firefox|FxiOS)\//],
  ["Chrome", /\b(Chrome|CriOS|Chromium)\//],
  ["Safari", /\bSafari\//],
];

/** Grandes familles seulement : ni version, ni modèle. Un iPad récent se présente comme un Mac, donc « ordinateur ». */
export function readAgent(ua: string | null | undefined): Agent {
  if (!ua) return { device: null, browser: null, app: null };
  const browser = BROWSERS.find(([, re]) => re.test(ua))?.[0] ?? null;
  const device = /\biPad\b|\bTablet\b/.test(ua) || (/\bAndroid\b/.test(ua) && !/\bMobile\b/.test(ua)) ? "tablet" : /\bMobile\b|\biPhone\b/.test(ua) ? "mobile" : "desktop";
  // Ouvert depuis l'appli Instagram ou LinkedIn : l'origine est connue même quand la page d'origine ne l'est pas
  return { device, browser, app: browser === "Instagram" || browser === "LinkedIn" || browser === "Facebook" ? `${browser.toLowerCase()}.com` : null };
}
