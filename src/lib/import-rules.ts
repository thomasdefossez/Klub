// Reprise des abonnés d'un autre outil : lecture du fichier. Sans dépendance serveur : tourne dans le navigateur du média, testé par npm test.
// Le fichier ne quitte pas son ordinateur : seules les lignes à reprendre sont envoyées, et la base les revérifie (import_rows).
export const MAX_BYTES = 10_000_000;
export const MAX_ROWS = 20_000;
/** Au-delà, la colonne choisie n'est sans doute pas un statut ou une formule */
export const MAX_VALUES = 40;

export type Table = { headers: string[]; rows: string[][]; /** numéro de chaque ligne dans le fichier */ lines: number[] };
export type FileError = "excel" | "empty" | "tooBig" | "tooMany";

export const FIELDS = ["email", "first", "last", "name", "end", "start", "status", "plan", "line1", "line2", "postcode", "city", "country"] as const;
export type Field = (typeof FIELDS)[number];
export const PAPER_FIELDS: readonly Field[] = ["line1", "line2", "postcode", "city", "country"];
/** Champ -> numéro de colonne */
export type Mapping = Partial<Record<Field, number>>;

const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[a-z]{2,24}$/;
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Octets -> texte. Excel enregistre souvent en Windows-1252, sans le dire. */
export function decode(bytes: Uint8Array): string | FileError {
  if (bytes.length > MAX_BYTES) return "tooBig";
  // « PK » : un vrai fichier Excel (.xlsx) ; D0 CF : l'ancien format (.xls)
  if ((bytes[0] === 0x50 && bytes[1] === 0x4b) || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) return "excel";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function split(text: string, sep: string): { cells: string[]; line: number }[] {
  const out: { cells: string[]; line: number }[] = [];
  let cells: string[] = [], cell = "", quoted = false, line = 1, start = 1;
  const end = () => {
    cells.push(cell.trim());
    if (cells.some(Boolean)) out.push({ cells, line: start });
    cells = [];
    cell = "";
    start = line;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\n") line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (c === sep) { cells.push(cell.trim()); cell = ""; }
    else if (c === "\n") end();
    else if (c !== "\r") cell += c;
  }
  end();
  return out;
}

/** Texte -> tableau. Le séparateur est celui qui découpe le mieux le début du fichier. `column` nomme les colonnes d'un fichier sans titres. */
export function parseTable(raw: string, column: (n: number) => string): Table | FileError {
  const text = raw.replace(/^\ufeff/, "").replace(/^sep=.\r?\n/i, "");
  const head = text.slice(0, 20_000);
  const width = (sep: string) => { const l = split(head, sep); return Math.min(...l.slice(0, 3).map((x) => x.cells.length)); };
  const sep = [";", ",", "\t", "|"].map((s) => ({ s, n: width(s) })).sort((a, b) => b.n - a.n)[0]!.s;
  const lines = split(text, sep);
  if (!lines.length) return "empty";
  const titled = !lines[0]!.cells.some((c) => EMAIL.test(c.toLowerCase()));
  const body = titled ? lines.slice(1) : lines;
  if (!body.length) return "empty";
  if (body.length > MAX_ROWS) return "tooMany";
  const n = Math.max(...lines.slice(0, 50).map((l) => l.cells.length));
  const headers = Array.from({ length: n }, (_, i) => (titled && lines[0]!.cells[i]) || column(i + 1));
  return { headers, rows: body.map((l) => l.cells), lines: body.map((l) => l.line) };
}

// Titres reconnus, du plus sûr au moins sûr, dans l'ordre où les champs se servent. Une colonne ne sert qu'une fois.
const TITLES: [Field, RegExp[]][] = [
  ["email", [/^(e ?mail|courriel|mail)$/, /\be ?mail\b|courriel|\bcorreo\b/, /\bmail\b/]],
  ["postcode", [/code postal|postal code|postcode|^cp$|\bzip\b|^cap$|\bplz\b|postleitzahl|codigo postal/]],
  ["line2", [/complement|(address|adresse|line|ligne) ?2\b/]],
  ["first", [/prenom|first ?name|given name|vorname|^nombre$|^nome$/]],
  ["last", [/^nom$|nom de famille|last ?name|surname|family name|cognome|apellido|nachname/]],
  ["name", [/^name$|full ?name|(customer|client|subscriber|member) name|nom complet|nom (et )?prenom|nom (du |de l )?(client|abonne)/]],
  ["end", [/echeance|current period end|next (billing|payment|renewal|charge)|prochain|renouvellement|renewal|scadenza|vencimiento|verlangerung/, /\bfin\b|\bend date\b|expir|valid until|paid until|\bfine\b|ablauf|laufzeitende/, /\bends?\b/]],
  ["start", [/\bdebut\b|\bstart\b|inscription|abonne depuis|subscribed|\bsince\b|\binizio\b|\binicio\b|\balta\b|beginn/, /\bcreated\b|creation|\bdate\b/]],
  ["status", [/^(status|statut|etat|state|stato|estado)$/, /\b(status|statut|etat|stato|estado)\b/]],
  ["plan", [/formule|\bplan\b|\boffre\b|\boffer\b|\btier\b|\bpiano\b|\btarif\b/, /produit|product|abonnement|subscription (type|name)/]],
  ["city", [/\bville\b|\bcity\b|\btown\b|citta|ciudad|^ort$|\bstadt\b/]],
  ["country", [/\bpays\b|country|paese|\bpais\b|^land$/]],
  ["line1", [/(address|adresse|line|ligne) ?1\b|\bstreet\b|\brue\b|^(address|adresse|indirizzo|direccion|strasse)$/]],
];
const NEVER = /\btrial\b|\bessai\b|\bcancel|\bid\b/; // « Trial End », « Canceled At », « Plan ID » : proches, mais à côté

export function guessMapping(headers: string[], paper: boolean): Mapping {
  const names = headers.map(plain);
  const used = new Set<number>();
  const map: Mapping = {};
  for (const [field, patterns] of TITLES) {
    if (!paper && PAPER_FIELDS.includes(field)) continue;
    for (const re of patterns) {
      const i = names.findIndex((h, k) => !used.has(k) && re.test(h) && !NEVER.test(h));
      if (i < 0) continue;
      used.add(i);
      map[field] = i;
      break;
    }
  }
  if (map.first !== undefined || map.last !== undefined) delete map.name;
  return map;
}

/** Valeurs différentes d'une colonne, les plus fréquentes d'abord. `null` : trop nombreuses. */
export function valuesOf(t: Table, col: number | undefined): { value: string; n: number }[] | null {
  if (col === undefined) return [];
  const m = new Map<string, number>();
  for (const r of t.rows) {
    const v = r[col] ?? "";
    m.set(v, (m.get(v) ?? 0) + 1);
    if (m.size > MAX_VALUES) return null;
  }
  return [...m].map(([value, n]) => ({ value, n })).sort((a, b) => b.n - a.n);
}

/** ended : ne se renouvelle plus, garde l'accès jusqu'à son échéance ; skip : laissé de côté */
export const STATES = ["active", "paused", "ended", "skip"] as const;
export type State = (typeof STATES)[number];
/** État deviné, ou `null` : c'est au média de choisir */
export function guessState(value: string): State | null {
  const v = plain(value);
  if (/^(inacti|unpaid|impaye|cancel|resili|expire|termin|ended|finished|stopp|arrete|annul|disdett|scadut|caducad|gekundigt|abgelaufen|non actif|not active|incomplete)/.test(v)) return "ended";
  if (/^(paus|suspend|sospes|hold|on hold)/.test(v)) return "paused";
  if (/^(acti|attiv|aktiv|en cours|running|valid|trialing|abonne$|subscribed|live$|oui$|yes$|true$|1$)/.test(v)) return "active";
  return null;
}

type OfferLite = { id: string; kind: string; label: string };
/** Offre devinée : même nom, sinon la seule offre au même rythme. `null` : à choisir. */
export function guessOffer(value: string, offers: OfferLite[]): string | null {
  const v = plain(value);
  if (!v) return null;
  const same = offers.filter((o) => plain(o.label) === v);
  if (same.length === 1) return same[0]!.id;
  const kind = /trimest|quarter|vierteljahr/.test(v) ? "quarter" : /mensuel|month|mois|mensil|mensual|monat/.test(v) ? "month" : /annuel|annual|year|\ban\b|anual|jahr/.test(v) ? "year" : null;
  const near = offers.filter((o) => o.kind === kind);
  return near.length === 1 ? near[0]!.id : null;
}

export type Order = "dmy" | "mdy";
const SLASHED = /^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4}|\d{2})(?:[ T,].*)?$/;
/** Jour ou mois en premier ? `sure` faux : le fichier ne permet pas de trancher. */
export function guessOrder(t: Table, cols: (number | undefined)[]): { order: Order; sure: boolean } {
  let seen = false;
  for (const col of cols) {
    if (col === undefined) continue;
    for (const r of t.rows) {
      const m = SLASHED.exec(r[col] ?? "");
      if (!m) continue;
      if (Number(m[1]) > 12) return { order: "dmy", sure: true };
      if (Number(m[2]) > 12) return { order: "mdy", sure: true };
      if (m[1] !== m[2]) seen = true;
    }
  }
  return { order: "dmy", sure: !seen };
}

/** Date du fichier -> AAAA-MM-JJ. `null` : vide ; `undefined` : illisible. */
export function readDate(raw: string, order: Order): string | null | undefined {
  const v = raw.trim();
  if (!v || /^(null|n\/?a|none|-+|0000-00-00.*)$/i.test(v)) return null;
  let y: number, m: number, d: number;
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(v);
  const local = SLASHED.exec(v);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (local) {
    y = Number(local[3]);
    if (local[3]!.length === 2) y += y < 70 ? 2000 : 1900;
    [d, m] = order === "dmy" ? [Number(local[1]), Number(local[2])] : [Number(local[2]), Number(local[1])];
  } else if (/^\d{5}(\.\d+)?$/.test(v)) {
    // Nombre de jours d'Excel, quand la colonne n'était pas au format « date »
    const x = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(v)) * 864e5);
    [y, m, d] = [x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()];
  } else return undefined;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return undefined;
  return check.toISOString().slice(0, 10);
}

const COUNTRIES: Record<string, string> = {
  france: "FR", belgique: "BE", belgium: "BE", belgie: "BE", suisse: "CH", switzerland: "CH", schweiz: "CH", svizzera: "CH", luxembourg: "LU", monaco: "MC",
  allemagne: "DE", germany: "DE", deutschland: "DE", espagne: "ES", spain: "ES", espana: "ES", italie: "IT", italy: "IT", italia: "IT", "royaume uni": "GB", "united kingdom": "GB", uk: "GB",
};

export type ImportRow = {
  email: string; first: string; last: string; offer: string | null; status: "active" | "paused" | "ended"; start: string | null; end: string | null;
  line1?: string; line2?: string; postcode?: string; city?: string; country?: string;
};
export const PROBLEMS = ["noEmail", "badEmail", "badEnd", "badStart"] as const;
export type Problem = (typeof PROBLEMS)[number];
export type Reading = {
  /** à reprendre : actifs et suspendus */
  open: ImportRow[];
  /** terminés dans l'ancien outil : ferment l'accès de ceux qu'une reprise précédente avait ouverts */
  ended: ImportRow[];
  /** échéance déjà passée alors que le statut dit actif : signe d'une mauvaise colonne s'il y en a beaucoup */
  late: number;
  /** ne se renouvellent plus, mais ont payé jusqu'à une date à venir */
  leaving: number;
  skipped: number;
  duplicates: number;
  noEnd: number;
  noStart: number;
  noOffer: number;
  /** pays inconnu, ou adresse incomplète : la personne est reprise sans adresse */
  noAddress: number;
  problems: { line: number; problem: Problem; value: string }[];
};
export type Choices = { mapping: Mapping; states: Record<string, State | null>; offers: Record<string, string | null>; order: Order; today: string };

/** Une valeur du fichier peut s'appeler « constructor » */
const pick = <T,>(m: Record<string, T | null>, k: string) => (Object.hasOwn(m, k) ? m[k]! : null);

/** Lit chaque ligne avec les choix du média. Rien n'est deviné ici : une ligne qu'on ne sait pas lire est mise de côté et montrée. */
export function readRows(t: Table, c: Choices): Reading {
  const out: Reading = { open: [], ended: [], late: 0, leaving: 0, skipped: 0, duplicates: 0, noEnd: 0, noStart: 0, noOffer: 0, noAddress: 0, problems: [] };
  const limit = `${Number(c.today.slice(0, 4)) + 10}${c.today.slice(4)}`;
  const best = new Map<string, ImportRow>();
  t.rows.forEach((r, i) => {
    const get = (f: Field) => { const k = c.mapping[f]; return k === undefined ? "" : (r[k] ?? "").trim(); };
    const bad = (problem: Problem, value: string) => { out.problems.push({ line: t.lines[i]!, problem, value: value.slice(0, 80) }); };
    const state = c.mapping.status === undefined ? "active" : pick(c.states, get("status"));
    if (state === "skip" || state === null) { out.skipped++; return; }
    const email = get("email").toLowerCase();
    if (!email) return bad("noEmail", "");
    if (!EMAIL.test(email) || email.length > 120) return bad("badEmail", email);
    let end = readDate(get("end"), c.order);
    if (end === undefined) return bad("badEnd", get("end"));
    const start = readDate(get("start"), c.order);
    if (start === undefined) return bad("badStart", get("start"));
    if (end && end > limit) end = null; // « 31/12/2099 » : sans fin
    const past = !!end && end < c.today;
    const status: ImportRow["status"] = past || (state === "ended" && !end) ? "ended" : state === "ended" ? "active" : state;
    const [head = "", ...rest] = get("name").split(/\s+/);
    const row: ImportRow = { email, first: (get("first") || head).slice(0, 60), last: (get("last") || rest.join(" ")).slice(0, 60), offer: pick(c.offers, get("plan")), status, start: start && start > c.today ? null : start, end };
    if (c.mapping.line1 !== undefined && status !== "ended") {
      const where = plain(get("country"));
      const country = !where ? "FR" : /^[a-z]{2}$/.test(where) && where !== "uk" ? where.toUpperCase() : COUNTRIES[where];
      const a = { line1: get("line1"), line2: get("line2").slice(0, 100), postcode: get("postcode"), city: get("city") };
      // Excel retire le zéro au début des codes postaux
      if (country === "FR" && /^\d{4}$/.test(a.postcode)) a.postcode = `0${a.postcode}`;
      if (country && a.line1 && a.line1.length <= 100 && a.postcode && a.postcode.length <= 12 && a.city && a.city.length <= 60) Object.assign(row, a, { country });
    }
    const old = best.get(email);
    if (old) out.duplicates++;
    // Deux lignes pour une personne : celle qui donne l'accès le plus longtemps
    const rank = (x: ImportRow) => `${x.status === "ended" ? 0 : 1}${x.end ?? ""}`;
    if (!old || rank(row) > rank(old)) best.set(email, row);
    if (state !== "ended" && past) out.late++;
    if (state === "ended" && status === "active") out.leaving++;
  });
  for (const row of best.values()) {
    if (row.status === "ended") { out.ended.push(row); continue; }
    out.open.push(row);
    if (!row.end) out.noEnd++;
    if (!row.start) out.noStart++;
    if (!row.offer) out.noOffer++;
    if (c.mapping.line1 !== undefined && !row.line1) out.noAddress++;
  }
  return out;
}
