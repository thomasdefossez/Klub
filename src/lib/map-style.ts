import type { LayerSpecification, StyleSpecification } from "@maplibre/maplibre-gl-style-spec";

// Fond de carte aux couleurs de Klubo, dessiné dans le navigateur à partir des données du Plan IGN (sans clé).
// Volontairement calme : rues, eau, verdure, bâti et noms. Le reste gênerait la lecture d'une tournée.
const IGN = "https://data.geopf.fr";
const C = { land: "#F4F0FF", town: "#EDE6FF", building: "#E2D8FA", green: "#D3F2E2", water: "#BFE0FF", street: "#FFFFFF", main: "#FFF3BF", edge: "#DDD2F7", rail: "#C6B8EA", name: "#6A5D94", place: "#1B1238", sea: "#3E78B2" };
const NORMAL = ["Source Sans Pro Regular"];
const BOLD = ["Source Sans Pro Bold"];

type Line = Extract<LayerSpecification, { type: "line" }>;
type Filter = NonNullable<Line["filter"]>;
const wide = (at12: number, at15: number, at18: number): NonNullable<Line["paint"]>["line-width"] => ["interpolate", ["exponential", 1.5], ["zoom"], 9, at12 / 3, 12, at12, 15, at15, 18, at18];
const plan = { source: "ign" } as const;
const round = { "line-cap": "round", "line-join": "round" } as const;

const kind = (...names: string[]): Filter => ["any", ...names.map((n) => [">=", ["index-of", n, ["get", "symbo"]], 0])] as Filter;
const BIG = kind("AUTOROU", "PRINCIPALE", "REGIONALE");
const SMALL = ["!", BIG] as Filter;
const TOWN = ["any", kind("COMMUNE"), [">=", ["index-of", "COMMUNE", ["upcase", ["get", "txt_typo"]]], 0]] as Filter;
const AREA = ["all", ["!", TOWN], ["!=", ["get", "txt_typo"], "TYPO_E_GE"]] as Filter;
const WIDTH = { small: [0.6, 5, 26], big: [2.2, 8, 34] } as const;

// Une rue = un bord puis un remplissage. Les bords d'abord, sinon les carrefours seraient barrés.
function roads(level: string): LayerSpecification[] {
  const layer = (id: string, filter: Filter, color: string, [a, b, c]: readonly [number, number, number], extra: number, minzoom: number): LayerSpecification => ({
    ...plan, id: `${level}-${id}`, type: "line", "source-layer": level, filter, minzoom, layout: round, paint: { "line-color": color, "line-width": wide(a + extra / 2, b + extra, c + extra) },
  });
  return [
    layer("small-edge", SMALL, C.edge, WIDTH.small, 1.6, 13),
    layer("big-edge", BIG, C.edge, WIDTH.big, 1.6, 8),
    layer("small", SMALL, C.street, WIDTH.small, 0, 11),
    layer("big", BIG, C.main, WIDTH.big, 0, 6),
  ];
}

export function mapStyle(credit: string): StyleSpecification {
  return {
    version: 8,
    glyphs: `${IGN}/annexes/ressources/vectorTiles/fonts/{fontstack}/{range}.pbf`,
    sources: { ign: { type: "vector", tiles: [`${IGN}/tms/1.0.0/PLAN.IGN/{z}/{x}/{y}.pbf`], maxzoom: 18, attribution: credit } },
    layers: [
      { id: "land", type: "background", paint: { "background-color": C.land } },
      { ...plan, id: "town", type: "fill", "source-layer": "bati_zone_surf", paint: { "fill-color": C.town } },
      { ...plan, id: "green", type: "fill", "source-layer": "ocs_vegetation_surf", paint: { "fill-color": C.green } },
      { ...plan, id: "water", type: "fill", "source-layer": "hydro_surf", paint: { "fill-color": C.water } },
      { ...plan, id: "river", type: "line", "source-layer": "hydro_reseau", layout: round, paint: { "line-color": C.water, "line-width": wide(0.8, 2.5, 8) } },
      { ...plan, id: "building", type: "fill", "source-layer": "bati_surf", minzoom: 14, paint: { "fill-color": C.building, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, 1] } },
      { ...plan, id: "path", type: "line", "source-layer": "routier_chemin", minzoom: 14, layout: round, paint: { "line-color": C.street, "line-width": wide(0.4, 2, 9) } },
      { ...plan, id: "square", type: "fill", "source-layer": "routier_surf", minzoom: 14, paint: { "fill-color": C.street } },
      { ...plan, id: "rail", type: "line", "source-layer": "ferre", minzoom: 10, paint: { "line-color": C.rail, "line-width": wide(0.8, 1.4, 3) } },
      ...roads("routier_route"),
      { ...plan, id: "path-up", type: "line", "source-layer": "routier_chemin_sup", minzoom: 14, layout: round, paint: { "line-color": C.street, "line-width": wide(0.4, 2, 9) } },
      ...roads("routier_route_sup"),
      { ...plan, id: "rail-up", type: "line", "source-layer": "ferre_sup", minzoom: 10, paint: { "line-color": C.rail, "line-width": wide(0.8, 1.4, 3) } },
      { ...plan, id: "water-name", type: "symbol", "source-layer": "toponyme_hydro_lin", minzoom: 13, layout: { "symbol-placement": "line", "text-field": ["get", "texte"], "text-font": NORMAL, "text-size": 13 }, paint: { "text-color": C.sea, "text-halo-color": C.water, "text-halo-width": 1 } },
      { ...plan, id: "street-name", type: "symbol", "source-layer": "toponyme_routier_odonyme_lin", minzoom: 14, layout: { "symbol-placement": "line", "text-field": ["step", ["zoom"], ["get", "nom_gauche"], 17, ["get", "nom_desabrege"]], "text-font": NORMAL, "text-size": ["interpolate", ["linear"], ["zoom"], 14, 10, 15, 11.5, 18, 15], "text-max-angle": 30 }, paint: { "text-color": C.name, "text-halo-color": C.street, "text-halo-width": 1.5 } },
      // Les quartiers restent discrets, et les noms de résidences sont écartés : les points de la tournée passent avant
      { ...plan, id: "area-name", type: "symbol", "source-layer": "toponyme_localite_ponc", minzoom: 13, filter: AREA, layout: { "text-field": ["get", "texte"], "text-font": NORMAL, "text-size": 14, "text-letter-spacing": 0.04, "text-max-width": 8, "text-padding": 8 }, paint: { "text-color": C.name, "text-halo-color": C.land, "text-halo-width": 1.8 } },
      { ...plan, id: "town-name", type: "symbol", "source-layer": "toponyme_localite_ponc", filter: TOWN, layout: { "text-field": ["get", "texte"], "text-font": BOLD, "text-size": ["interpolate", ["linear"], ["zoom"], 5, 11, 10, 14, 15, 18], "text-max-width": 8, "text-padding": 8 }, paint: { "text-color": C.place, "text-halo-color": C.land, "text-halo-width": 1.8 } },
    ],
  };
}
