import "server-only";
import { judge, searchAddress } from "@/lib/address";
import { lengthOf, type Place } from "@/lib/tour";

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

async function leg(places: Place[], signal: AbortSignal): Promise<{ metres: number; path: Place[] }> {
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
    const body = (await res.json()) as { distance?: number; geometry?: { coordinates?: Place[] } };
    if (typeof body.distance !== "number" || !Array.isArray(body.geometry?.coordinates)) throw new Error("réponse inattendue");
    return { metres: body.distance, path: body.geometry.coordinates };
  }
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
  const legs: { metres: number; path: Place[] }[] = [];
  const signal = AbortSignal.timeout(20_000);
  try {
    // Trois demandes à la fois : le service limite le débit
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(3, parts.length) }, async () => {
      while (next < parts.length) { const i = next++; legs[i] = await leg(parts[i], signal); }
    }));
  } catch (e) {
    console.error("[tournée] trajet indisponible :", e instanceof Error ? e.message : "erreur");
    return straight;
  }
  return { metres: legs.reduce((sum, l) => sum + l.metres, 0), path: legs.flatMap((l) => l.path), street: true };
}
