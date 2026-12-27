import "server-only";
import { judge, searchAddress } from "@/lib/address";
import { crow, lengthOf, type Place } from "@/lib/tour";

// Carte des tournées : place d'une adresse et trajet à pied, par les services ouverts de l'IGN (sans clé).
// Seules des adresses et des positions partent : ni nom, ni email, ni identifiant. Rien de tout cela dans les journaux.
const ROUTE_URL = "https://data.geopf.fr/navigation/itineraire";
const PER_CALL = 17; // départ, 15 étapes et arrivée : la limite du service
const MAX_STOPS = 400;

export type Located = { geo: "exact" | "near"; lon: number; lat: number } | { geo: "none"; lon: null; lat: null };
const NOWHERE: Located = { geo: "none", lon: null, lat: null };

/** Place d'une adresse. null : service indisponible, à réessayer plus tard. */
export async function locate(a: { line1: string; postcode: string; city: string; country: string }): Promise<Located | null> {
  if (a.country !== "FR") return NOWHERE;
  const found = await searchAddress(`${a.line1} ${a.postcode} ${a.city}`);
  if (!found) return null;
  const { status } = judge({ ...a, line2: null }, found);
  const at = found[0]?.at;
  // Une réponse dans un autre département n'est pas la bonne
  if (status === "not_found" || !at || found[0].postcode?.slice(0, 2) !== a.postcode.slice(0, 2)) return NOWHERE;
  return { geo: status === "ok" ? "exact" : "near", lon: at[0], lat: at[1] };
}

/** Le dépôt, tapé d'une traite. L'adresse rendue est celle que l'IGN a reconnue. */
export async function locateDepot(text: string): Promise<{ address: string; lon: number; lat: number } | "unknown" | "unavailable"> {
  const found = await searchAddress(text);
  if (!found) return "unavailable";
  const f = found[0];
  if (!f?.at || !f.name || !f.city || f.type === "municipality" || (f.score ?? 0) < 0.6) return "unknown";
  return { address: `${f.name}, ${f.postcode} ${f.city}`.slice(0, 200), lon: f.at[0], lat: f.at[1] };
}

/** street : par les rues. Sinon, à vol d'oiseau. */
export type Walk = { metres: number; path: Place[]; street: boolean };

type Leg = { metres: number; path: Place[]; parts: number[] };
async function leg(places: Place[], signal: AbortSignal): Promise<Leg> {
  const at = (p: Place) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
  const q = new URLSearchParams({
    resource: "bdtopo-osrm", profile: "pedestrian", optimization: "shortest", getSteps: "false", geometryFormat: "geojson", distanceUnit: "meter",
    start: at(places[0]), end: at(places[places.length - 1]),
    ...(places.length > 2 && { intermediates: places.slice(1, -1).map(at).join("|") }),
  });
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${ROUTE_URL}?${q}`, { signal, cache: "no-store" });
    if (res.status === 429 && attempt < 2) { await new Promise((r) => setTimeout(r, 1000 * (attempt + 1))); continue; }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { distance?: number; geometry?: { coordinates?: Place[] }; portions?: { distance?: number }[] };
    const parts = body.portions?.map((p) => p.distance);
    if (typeof body.distance !== "number" || !Array.isArray(body.geometry?.coordinates) || parts?.length !== places.length - 1 || !parts.every((m) => typeof m === "number")) throw new Error("réponse inattendue");
    return { metres: body.distance, path: body.geometry.coordinates, parts };
  }
}

/** Plusieurs trajets, trois demandes à la fois : le service limite le débit. null s'il en manque un. */
async function legsOf(lists: Place[][], within: number): Promise<Leg[] | null> {
  const legs: Leg[] = [];
  const signal = AbortSignal.timeout(within);
  try {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(3, lists.length) }, async () => {
      while (next < lists.length) { const i = next++; legs[i] = await leg(lists[i], signal); }
    }));
    return legs;
  } catch (e) {
    console.error("[tournée] trajet indisponible :", e instanceof Error ? e.message : "erreur");
    return null;
  }
}

/**
 * Distances à pied par les rues entre ces places (le dépôt, s'il y en a un, à la fin), pour calculer l'ordre.
 * Toutes les paires d'une petite tournée ; au-delà, chaque abonné et ses plus proches voisins, le reste étant estimé.
 * null si l'IGN ne répond pas ou si la tournée est trop longue : le calcul se fait alors à vol d'oiseau.
 */
export async function streets(places: Place[]): Promise<Float64Array[] | null> {
  const spots = [...new Map(places.map((p) => [p.join(), p])).values()];
  const n = spots.length;
  if (n < 3 || n > MAX_STOPS) return null;
  const air = crow(spots);
  const near = n <= 25 ? n - 1 : n <= 120 ? 8 : 5;
  const todo = spots.map(() => new Set<number>());
  spots.forEach((_, i) => {
    [...spots.keys()].filter((j) => j !== i).sort((a, b) => air[i][a] - air[i][b]).slice(0, near).forEach((j) => { todo[i].add(j); todo[j].add(i); });
  });
  // Une demande mesure jusqu'à 16 paires à la suite : on enchaîne celles qui manquent
  const chains: number[][] = [];
  for (let from = 0; from < n;) {
    if (!todo[from].size) { from++; continue; }
    const chain = [from];
    while (chain.length < PER_CALL) {
      const last = chain[chain.length - 1];
      const to = [...todo[last]].sort((a, b) => todo[b].size - todo[a].size)[0];
      if (to === undefined) break;
      todo[last].delete(to);
      todo[to].delete(last);
      chain.push(to);
    }
    chains.push(chain);
  }
  const legs = await legsOf(chains.map((c) => c.map((i) => spots[i])), 15_000);
  if (!legs) return null;
  const known = new Map<string, number>();
  let [walked, flown] = [0, 0];
  chains.forEach((c, k) => legs[k].parts.forEach((m, i) => {
    known.set(`${c[i]}-${c[i + 1]}`, m).set(`${c[i + 1]}-${c[i]}`, m); // à pied, l'aller vaut le retour
    walked += m;
    flown += air[c[i]][c[i + 1]];
  }));
  const detour = flown ? Math.max(1, walked / flown) : 1.3;
  const rank = new Map(spots.map((p, i) => [p.join(), i]));
  const at = places.map((p) => rank.get(p.join())!);
  return at.map((i) => Float64Array.from(at, (j) => (i === j ? 0 : known.get(`${i}-${j}`) ?? air[i][j] * detour)));
}

/** Le trajet à pied dans cet ordre. Si l'IGN ne répond pas, des lignes droites. */
export async function walk(places: Place[]): Promise<Walk> {
  const straight: Walk = { metres: lengthOf(places), path: places, street: false };
  // Même immeuble : un seul arrêt pour le trajet
  const stops = places.filter((p, i) => !i || p[0] !== places[i - 1][0] || p[1] !== places[i - 1][1]);
  if (stops.length < 2) return { ...straight, street: true };
  if (stops.length > MAX_STOPS) return straight;
  const parts: Place[][] = [];
  for (let i = 0; i < stops.length - 1; i += PER_CALL - 1) parts.push(stops.slice(i, i + PER_CALL));
  const legs = await legsOf(parts, 20_000);
  if (!legs) return straight;
  return { metres: legs.reduce((sum, l) => sum + l.metres, 0), path: legs.flatMap((l) => l.path), street: true };
}
