// Vérification d'une adresse postale française avec la Base Adresse Nationale (service de géocodage de l'IGN, ouvert, sans clé).
// Seule l'adresse part vers l'IGN : ni nom, ni email, ni identifiant.
const SEARCH_URL = "https://data.geopf.fr/geocodage/search";

export type AddressStatus = "ok" | "review" | "not_found" | "unchecked";
export type AddressReason = "number" | "postcode" | "city" | "street" | "foreign" | "unavailable" | "manual" | "returned" | "imported";
export type AddressInput = { line1: string; line2: string | null; postcode: string; city: string; country: string };
export type AddressCheck = {
  status: AddressStatus;
  reason: AddressReason | null;
  std_line1: string | null;
  std_postcode: string | null;
  std_city: string | null;
  insee: string | null;
  score: number | null;
};

export type Feature = {
  type?: string;
  score?: number;
  housenumber?: string;
  name?: string;
  postcode?: string;
  citycode?: string;
  city?: string;
  at?: [number, number];
};

const NOTHING = { std_line1: null, std_postcode: null, std_city: null, insee: null, score: null };
const MIN_PROPOSAL = 0.5; // en dessous, la réponse n'a plus de rapport avec la saisie

const plain = (s: string) =>
  s.replace(/œ/gi, "oe").replace(/æ/gi, "ae").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();

// Présentation postale : majuscules, sans accent ni ponctuation, 38 caractères par ligne.
// La voie n'est abrégée que si la ligne est trop longue.
const SHORT: [RegExp, string][] = [
  [/\bBOULEVARD\b/, "BD"], [/\bAVENUE\b/, "AV"], [/\bPLACE\b/, "PL"], [/\bROUTE\b/, "RTE"], [/\bCHEMIN\b/, "CHE"],
  [/\bIMPASSE\b/, "IMP"], [/\bALLEES?\b/, "ALL"], [/\bSQUARE\b/, "SQ"], [/\bFAUBOURG\b/, "FG"], [/\bRESIDENCE\b/, "RES"],
  [/\bGENERAL\b/, "GAL"], [/\bMARECHAL\b/, "MAL"], [/\bPROFESSEUR\b/, "PR"], [/\bDOCTEUR\b/, "DR"], [/\bCOMMANDANT\b/, "CDT"],
  [/\bSAINTE\b/, "STE"], [/\bSAINT\b/, "ST"],
];
export function postalLine(s: string) {
  let out = plain(s);
  for (const [re, by] of SHORT) {
    if (out.length <= 38) break;
    out = out.replace(re, by);
  }
  return out;
}

// « 8 bis », « 8B » et « 8 b » désignent le même numéro ; un R isolé est l'abréviation de « rue » (« 8 r du Port »)
const NUMBER = /^(\d{1,5})(?!\d)(?:\s*(BIS|TER|QUATER|[A-Z])\b(?<!\sR))?/;
function houseNumber(line: string): string | null {
  const m = NUMBER.exec(plain(line));
  if (!m) return null;
  const suffix = { BIS: "B", TER: "T", QUATER: "Q" }[m[2] ?? ""] ?? m[2] ?? "";
  return m[1].replace(/^0+(?=\d)/, "") + suffix;
}

// Paris 11e, St Denis, Lyon Cedex 03 : comparés sans arrondissement, cedex ni abréviation
const cityKey = (c: string) =>
  plain(c).replace(/\bCEDEX\b.*$/, "").replace(/\b\d+(ER|E|EME)?\b/g, "").replace(/\bARRONDISSEMENT\b/, "")
    .replace(/\bSTE\b/g, "SAINTE").replace(/\bST\b/g, "SAINT").replace(/\s+/g, " ").trim();

// « 8 bd du Gal Leclerc » et « 8 Boulevard du Général Leclerc » : même rue. Le score du service ne suffit pas à le dire :
// il baisse avec les abréviations et reste haut pour une rue voisine (« rue » / « avenue » Victor Hugo).
const LONG: Record<string, string> = {
  R: "RUE", BD: "BOULEVARD", BLD: "BOULEVARD", BVD: "BOULEVARD", AV: "AVENUE", AVE: "AVENUE", PL: "PLACE", RTE: "ROUTE", CHE: "CHEMIN", CH: "CHEMIN",
  IMP: "IMPASSE", ALL: "ALLEE", ALLEES: "ALLEE", SQ: "SQUARE", FG: "FAUBOURG", FBG: "FAUBOURG", RES: "RESIDENCE", GAL: "GENERAL", MAL: "MARECHAL",
  PR: "PROFESSEUR", DR: "DOCTEUR", CDT: "COMMANDANT", ST: "SAINT", STE: "SAINTE",
};
const LINK = new Set(["DE", "DU", "DES", "LA", "LE", "LES", "L", "D", "A", "AU", "AUX", "ET"]);
const streetKey = (line: string) =>
  plain(line).replace(NUMBER, "").split(" ").map((w) => LONG[w] ?? w).filter((w) => w && !LINK.has(w)).join(" ");

export function judge(input: AddressInput, features: Feature[]): AddressCheck {
  const f = features[0];
  const score = typeof f?.score === "number" ? Math.max(0, Math.min(1, Math.round(f.score * 1000) / 1000)) : 0;
  // Une ville seule n'est pas une adresse : rien à proposer
  if (!f?.name || !f.city || !/^\d{5}$/.test(f.postcode ?? "") || score < MIN_PROPOSAL || f.type === "municipality") {
    return { ...NOTHING, status: "not_found", reason: null };
  }
  const found = {
    std_line1: postalLine(f.name).slice(0, 120),
    std_postcode: f.postcode!,
    std_city: postalLine(f.city).slice(0, 80),
    insee: /^[0-9AB]{5}$/.test(f.citycode ?? "") ? f.citycode! : null,
    score,
  };
  const wanted = houseNumber(input.line1);
  const reason: AddressReason | null =
    f.type !== "housenumber" || !f.housenumber || wanted !== houseNumber(f.housenumber) ? "number"
      : input.postcode.replace(/\s/g, "") !== f.postcode ? "postcode"
        : cityKey(input.city) !== cityKey(f.city) ? "city"
          : streetKey(input.line1) !== streetKey(f.name) ? "street"
            : null;
  // Numéro inconnu : on propose la voie reconnue en gardant le numéro saisi, à confirmer par l'équipe
  if (reason === "number" && f.type === "street") {
    const typed = /^\s*\d{1,5}(?:\s*(?:bis|ter|quater|[a-z])(?<!\sr))?(?=[\s,])/i.exec(input.line1)?.[0];
    if (typed) found.std_line1 = postalLine(`${typed} ${f.name}`).slice(0, 120);
  }
  return { ...found, status: reason ? "review" : "ok", reason };
}

export async function checkAddress(input: AddressInput): Promise<AddressCheck> {
  if (input.country !== "FR") return { ...NOTHING, status: "unchecked", reason: "foreign" };
  const found = await searchAddress(`${input.line1} ${input.postcode} ${input.city}`);
  return found ? judge(input, found) : { ...NOTHING, status: "unchecked", reason: "unavailable" };
}

/** La meilleure réponse de l'IGN, avec sa place [longitude, latitude]. null : service indisponible. */
export async function searchAddress(text: string): Promise<Feature[] | null> {
  const q = text.replace(/\s+/g, " ").trim().slice(0, 200);
  try {
    const res = await fetch(`${SEARCH_URL}?${new URLSearchParams({ q, limit: "1", index: "address", autocomplete: "0" })}`, {
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { features?: { properties?: Feature; geometry?: { coordinates?: [number, number] } }[] };
    if (!Array.isArray(body.features)) throw new Error("réponse inattendue");
    return body.features.map((x) => ({ ...x.properties, at: x.geometry?.coordinates }));
  } catch (e) {
    // Jamais l'adresse dans les journaux
    console.error("[adresse] vérification impossible :", e instanceof Error ? e.message : "erreur");
    return null;
  }
}
