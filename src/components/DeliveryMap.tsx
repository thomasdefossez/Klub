"use client";
import { useActionState, useEffect, useEffectEvent, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import type { GeoJSONSource, Map as MapView, MapLayerMouseEvent, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Choice } from "@/components/DeliveryForms";
import { Submit } from "@/components/Submit";
import { placeStop } from "@/lib/actions/delivery";
import { calculateTour, locateStops, restoreTour, saveDepot, type Calculated } from "@/lib/actions/delivery-map";
import type { Depot, MapStop } from "@/lib/delivery";
import type { Walk } from "@/lib/ign";
import { mapStyle } from "@/lib/map-style";
import { lengthOf, outline, type Place } from "@/lib/tour";

type MapLibre = typeof import("maplibre-gl");
const INK = "#1B1238";
const NOTHING: FeatureCollection = { type: "FeatureCollection", features: [] };
const feature = (geometry: Geometry, properties: Record<string, string | boolean>): Feature => ({ type: "Feature", geometry, properties });
const COLORS = ["#FFD23F", "#6EE7B7", "#FF9CCB", "#9CC9FF", "#FFB27A", "#C9B3FF", "#D5E86B", "#F2F2F2"];
const at = (s: MapStop): Place => [s.lon!, s.lat!];
const straight = (places: Place[]): Walk => ({ metres: lengthOf(places), path: places, street: false });

/** Les tournées sur le Plan IGN. first : le porteur affiché en arrivant, sinon tous les secteurs. */
export function DeliveryMap({ carriers, stops, depot, first }: { carriers: Choice[]; stops: MapStop[]; depot: Depot | null; first: string | null }) {
  const t = useTranslations("delivery");
  const tc = useTranslations("common");
  const f = useFormatter();
  const locale = useLocale();
  const [view, setView] = useState(first);
  const [picked, setPicked] = useState<string | null>(null);
  const [walks, setWalks] = useState<Record<string, Walk>>({});
  const [results, setResults] = useState<Record<string, Calculated>>({});
  const [problem, setProblem] = useState<"failed" | "stuck" | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [busy, start] = useTransition();

  const tours = useMemo(() => {
    const all = new Map(carriers.map((c, i) => [c.id, { ...c, color: COLORS[i % COLORS.length], stops: [] as MapStop[] }]));
    for (const s of stops) all.get(s.carrier_id)?.stops.push(s);
    return all;
  }, [carriers, stops]);
  const tour = view ? tours.get(view) : undefined;
  const seen = useMemo(() => tour?.stops.filter((s) => s.lon !== null) ?? [], [tour]);
  const places = useMemo((): Place[] => [...(depot ? [[depot.lon, depot.lat] as Place] : []), ...seen.map(at)], [depot, seen]);
  // Un trajet vaut pour ces places dans cet ordre : tout changement en redemande un
  const key = places.map((p) => p.join()).join(";");
  const walk = walks[key] ?? straight(places);
  const missing = stops.filter((s) => s.geo === null).length;
  const chosen = stops.find((s) => s.subscriber_id === picked);
  const km = (m: number) => f.number(m / 1000, { style: "unit", unit: "kilometer", maximumFractionDigits: 1, minimumFractionDigits: 1 });
  const result = view ? results[view] : undefined;
  const isResult = !!result?.changed && result.order.join() === seen.map((s) => s.subscriber_id).join();

  const known = !!walks[key];
  useEffect(() => {
    if (!view || known || !seen.length || busy) return;
    const stop = new AbortController();
    fetch(`/api/carriers/walk?c=${view}`, { signal: stop.signal })
      .then((r) => (r.ok ? (r.json() as Promise<Walk>) : Promise.reject(new Error())))
      .then((w) => setWalks((all) => ({ ...all, [key]: w })), () => { if (!stop.signal.aborted) setWalks((all) => ({ ...all, [key]: straight(places) })); });
    return () => stop.abort();
  }, [view, key, known, seen.length, busy, places]);

  const show = (id: string | null) => { setView(id); setPicked(null); setProblem(null); };
  const locateAll = () => start(async () => {
    setProblem(null);
    for (let last = Infinity; ;) {
      const r = await locateStops(locale).catch(() => null);
      if (!r) { setProblem("failed"); break; }
      if (r.stuck) { setProblem("stuck"); break; }
      if (!r.left || r.left >= last) break;
      last = r.left;
      setLeft(r.left);
    }
    setLeft(null);
  });
  const [tried, setTried] = useState<string[]>([]);
  const calculate = (id: string) => start(async () => {
    setProblem(null);
    const r = await calculateTour(locale, id).catch(() => null);
    setTried((all) => [...all, id]);
    if (!r) return setProblem("failed");
    setResults((all) => ({ ...all, [id]: r }));
  });
  const back = (id: string, r: Calculated) => start(async () => {
    setProblem(null);
    if (!(await restoreTour(locale, id, r.previous).catch(() => false))) return setProblem("failed");
    setResults((all) => { const rest = { ...all }; delete rest[id]; return rest; });
  });

  // Une tournée jamais rangée suit l'alphabet des rues, avec des allers-retours : on la calcule sans attendre un clic
  const raw = busy ? undefined : [...tours.values()].find((c) => (!view || c.id === view) && !tried.includes(c.id) && c.stops.length > 1 && c.stops.every((s) => !s.placed && s.geo !== null) && c.stops.filter((s) => s.lon !== null).length > 1)?.id;
  const auto = useEffectEvent(calculate);
  useEffect(() => { if (raw) auto(raw); }, [raw]);
  const fresh = tour?.stops.some((s) => s.placed) ? tour.stops.filter((s) => !s.placed && s.lon !== null).length : 0;

  return (
    <>
      {missing > 0 && (
        <section className="box" style={{ background: "var(--cream)" }}>
          <div><b>{t("map.missing", { n: missing })}</b><p className="hint">{t("map.locateHelp")}</p></div>
          <div><button type="button" className="btn" disabled={busy} onClick={locateAll}>{left ? t("map.locating", { n: left }) : t("map.locate")}</button></div>
        </section>
      )}
      {problem && <p className="msg err" role="alert" style={{ margin: 0 }}>{problem === "stuck" ? t("map.stuck") : tc("genericError")}</p>}
      <div className="row" role="group" aria-label={t("map.choose")}>
        <button type="button" className="st" aria-pressed={!view} onClick={() => show(null)}>{t("map.every")}</button>
        {[...tours.values()].map((c) => <button key={c.id} type="button" className="st" aria-pressed={view === c.id} onClick={() => show(c.id)}><i className="map-dot" style={{ "--c": c.color } as React.CSSProperties} />{c.name}</button>)}
      </div>
      <div className="map-cols">
        <Plan tours={[...tours.values()].filter((c) => !view || c.id === view)} numbered={!!view} path={view ? walk.path : null} depot={depot} picked={picked} pick={setPicked} view={view} total={stops.filter((s) => s.lon !== null).length} />
        <div className="stack">
          {chosen && <Picked key={`${chosen.subscriber_id}-${chosen.carrier_id}-${chosen.stop}`} s={chosen} last={tours.get(chosen.carrier_id)?.stops.length ?? 1} carriers={carriers} others={chosen.lon === null ? 0 : stops.filter((s) => s.lon === chosen.lon && s.lat === chosen.lat).length - 1} close={() => setPicked(null)} moved={(to) => { if (view && tours.has(to)) setView(to); }} />}
          {tour ? (
            <>
              <section className="box" aria-live="polite">
                {seen.length > 0 && <div>
                  <b className="price" style={{ fontSize: 34 }}>{km(walk.metres)}</b>
                  <p className="s" style={{ margin: "4px 0 0" }}>{t(walk.street ? "map.walk" : "map.fly")}{isResult && result.before.street === walk.street && <>, {t("map.insteadOf", { before: km(result.before.metres) })}</>}</p>
                </div>}
                {fresh > 0 && <p className="hint">{t("map.fresh", { n: fresh })}</p>}
                {known && !walk.street && <p className="hint">{t("map.noStreet")}</p>}
                {seen.length > 1 && <div><button type="button" className="btn" disabled={busy} onClick={() => calculate(tour.id)}>{t(busy && left === null ? "map.calculating" : "map.calculate")}</button></div>}
                {result && !result.changed && result.order.join() === seen.map((s) => s.subscriber_id).join() && <p className="hint" role="status">{t("map.already")}</p>}
                {isResult && <div><button type="button" className="ghost" disabled={busy} onClick={() => back(tour.id, result)}>{t("map.back")}</button></div>}
                {!tour.stops.length && <p className="hint">{t("map.nobody")}</p>}
              </section>
              {tour.stops.length > 0 && (
                <section className="box">
                  <h2>{t("stops")}</h2>
                  <ol className="map-tour">
                    {tour.stops.map((s) => (
                      <li key={s.subscriber_id}><button type="button" aria-pressed={picked === s.subscriber_id} onClick={() => setPicked(picked === s.subscriber_id ? null : s.subscriber_id)}>
                        <span className={`map-pin${s.geo === "exact" ? "" : " near"}`} style={{ "--c": s.lon === null ? "#fff" : tour.color } as React.CSSProperties}>{s.stop}</span>
                        <span style={{ overflowWrap: "anywhere" }}><b>{s.recipient}</b><br /><span className="s">{s.line1}{s.geo === "none" && <> · {t("map.none")}</>}</span></span>
                      </button></li>
                    ))}
                  </ol>
                </section>
              )}
            </>
          ) : [...tours.values()].map((c) => {
            const on = c.stops.filter((s) => s.lon !== null).map(at);
            return (
              <section className="box" key={c.id} style={{ gap: 4 }}>
                <h2 style={{ overflowWrap: "anywhere" }}><i className="map-dot" style={{ "--c": c.color } as React.CSSProperties} />{c.name}</h2>
                <p style={{ margin: 0 }}>{t("map.subscribers", { n: c.stops.length })}{on.length > 1 && <> · {km(lengthOf(depot ? [[depot.lon, depot.lat], ...on] : on))} {t("map.fly")}</>}</p>
              </section>
            );
          })}
          {!view && busy && left === null && <p className="hint" role="status">{t("map.calculating")}</p>}
          <DepotForm key={depot?.address ?? ""} depot={depot} />
        </div>
      </div>
    </>
  );
}

/** L'abonné choisi : son rang, son porteur. */
function Picked({ s, last, carriers, others, close, moved }: { s: MapStop; last: number; carriers: Choice[]; others: number; close: () => void; moved: (carrier: string) => void }) {
  const t = useTranslations("delivery");
  const tc = useTranslations("common");
  const locale = useLocale();
  const [state, action] = useActionState(placeStop, undefined);
  const hidden = <><input type="hidden" name="locale" value={locale} /><input type="hidden" name="subscriber" value={s.subscriber_id} /></>;
  return (
    <section className="box" style={{ background: "var(--cream)" }}>
      <div style={{ overflowWrap: "anywhere" }}><h2>{s.recipient}</h2><p style={{ margin: 0 }}>{s.line1}, {s.postcode} {s.city}</p>
        {s.geo === "near" && <p className="hint">{t("map.near")}</p>}{s.geo === "none" && <p className="hint">{t("map.none")}</p>}{others > 0 && <p className="hint">{t("map.together", { n: others })}</p>}</div>
      <div className="row">
        {([["earlier", s.stop - 1], ["later", s.stop + 1]] as const).map(([k, to]) => (
          <form key={k} action={action}>{hidden}<input type="hidden" name="how" value="keep" /><input type="hidden" name="stop" value={to} />
            {to < 1 || to > last ? <button type="button" className="ghost" disabled>{t(`map.${k}`)}</button> : <Submit className="ghost">{t(`map.${k}`)}</Submit>}</form>
        ))}
      </div>
      <form action={(fd) => { moved(String(fd.get("how"))); action(fd); }} className="ship-form">{hidden}
        <label className="f">{t("servedBy")}
          <select name="how" defaultValue={s.manual ? s.carrier_id : "auto"}>
            <option value="auto">{t("auto")}</option>
            {carriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="post">{t("post")}</option>
          </select>
        </label>
        <Submit className="ghost">{t("save")}</Submit>
      </form>
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{tc("genericError")}</p>}
      <div className="row between"><Link href={`/${locale}/app/subscribers/${s.subscriber_id}#address`}>{t("map.record")}</Link><button type="button" className="ghost" onClick={close}>{t("map.close")}</button></div>
    </section>
  );
}

function DepotForm({ depot }: { depot: Depot | null }) {
  const t = useTranslations("delivery");
  const tc = useTranslations("common");
  const [state, action] = useActionState(saveDepot, undefined);
  return (
    <details className="box" open={!depot}>
      <summary><b>{t("map.depotTitle")}</b>{depot && <span className="s"> · {depot.address}</span>}</summary>
      <form action={action} className="stack">
        <input type="hidden" name="locale" value={useLocale()} />
        <p className="hint">{t("map.depotHelp")}</p>
        <label className="f">{t("map.depotAddress")}<input type="text" name="address" maxLength={200} defaultValue={depot?.address} autoComplete="off" /></label>
        <div><Submit className="ghost">{t("save")}</Submit></div>
        {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{state.error === "unknown" ? t("map.err.unknown") : state.error === "unavailable" ? t("map.stuck") : tc("genericError")}</p>}
      </form>
    </details>
  );
}

type PlanTour = { id: string; name: string; color: string; stops: MapStop[] };

/** Le plan lui-même. MapLibre ne marche que dans le navigateur : chargé après l'affichage. */
function Plan({ tours, numbered, path, depot, picked, pick, view, total }: { tours: PlanTour[]; numbered: boolean; path: Place[] | null; depot: Depot | null; picked: string | null; pick: (id: string) => void; view: string | null; total: number }) {
  const t = useTranslations("delivery");
  const box = useRef<HTMLDivElement>(null);
  const framed = useRef<string | null>(null);
  const [ready, setReady] = useState<{ lib: MapLibre; map: MapView } | null>(null);
  const text = useRef({ credit: t("map.credit"), locale: { "Map.Title": t("map.title"), "NavigationControl.ZoomIn": t("map.zoomIn"), "NavigationControl.ZoomOut": t("map.zoomOut") } });

  useEffect(() => {
    let map: MapView | undefined;
    let gone = false;
    import("maplibre-gl").then((lib) => {
      if (gone || !box.current) return;
      lib.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);
      const { credit, locale } = text.current;
      // Molette coupée : elle bloquerait le défilement de la page. Le nord reste en haut.
      const m = map = new lib.Map({ container: box.current, style: mapStyle(credit), center: [2.4, 46.6], zoom: 4.5, minZoom: 4, maxZoom: 18.5, scrollZoom: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: { compact: false }, locale });
      m.touchZoomRotate.disableRotation();
      m.keyboard.disableRotation();
      m.addControl(new lib.NavigationControl({ showCompass: false }), "top-left");
      m.once("style.load", () => {
        if (gone) return;
        for (const id of ["areas", "tour", "dots"]) m.addSource(id, { type: "geojson", data: NOTHING });
        m.addLayer({ id: "areas", type: "fill", source: "areas", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.35 } }, "water-name");
        m.addLayer({ id: "areas-edge", type: "line", source: "areas", layout: { "line-join": "round" }, paint: { "line-color": INK, "line-width": 2.5, "line-dasharray": [2.5, 2] } }, "water-name");
        // Le trajet passe sous les noms de rues, qui restent lisibles
        m.addLayer({ id: "tour-edge", type: "line", source: "tour", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": INK, "line-width": 9 } }, "water-name");
        m.addLayer({ id: "tour", type: "line", source: "tour", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 4.5 } }, "water-name");
        m.addLayer({ id: "dots", type: "circle", source: "dots", paint: { "circle-radius": ["case", ["get", "on"], 11, 8], "circle-color": ["get", "color"], "circle-stroke-color": ["case", ["get", "on"], "#FF5CA8", INK], "circle-stroke-width": ["case", ["get", "on"], 4, 2.5] } });
        for (const [event, cursor] of [["mouseenter", "pointer"], ["mouseleave", ""]] as const) m.on(event, "dots", () => { m.getCanvas().style.cursor = cursor; });
        setReady({ lib, map: m });
      });
    }).catch(() => undefined); // sans plan, les listes suffisent
    return () => { gone = true; map?.remove(); };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const { lib, map } = ready;
    const markers: Marker[] = [];
    const areas: Feature[] = [];
    const dots: Feature[] = [];
    const seenAll: Place[] = [...(path ?? [])];
    for (const c of tours) {
      const seen = c.stops.filter((s) => s.lon !== null);
      seenAll.push(...seen.map(at));
      if (!numbered && seen.length > 2) { const ring = outline(seen.map(at)); areas.push(feature({ type: "Polygon", coordinates: [[...ring, ring[0]]] }, { color: c.color })); }
      // Un seul point par endroit ; un nouvel appui passe au voisin suivant
      const spots = new Map<string, MapStop[]>();
      for (const s of seen) { const k = at(s).join(); spots.set(k, [...(spots.get(k) ?? []), s]); }
      for (const group of spots.values()) {
        const i = group.findIndex((s) => s.subscriber_id === picked);
        const next = group[(i + 1) % group.length].subscriber_id;
        if (!numbered) { dots.push(feature({ type: "Point", coordinates: at(group[0]) }, { color: c.color, on: i >= 0, next })); continue; }
        const el = document.createElement("button");
        el.type = "button";
        el.className = `map-pin${group.every((s) => s.geo === "exact") ? "" : " near"}${i < 0 ? "" : " on"}`;
        el.style.setProperty("--c", c.color);
        el.textContent = `${group[Math.max(i, 0)].stop}${group.length > 1 ? "+" : ""}`;
        el.addEventListener("click", () => pick(next));
        markers.push(new lib.Marker({ element: el }).setLngLat(at(group[0])).addTo(map));
        el.setAttribute("aria-label", group.map((s) => `${s.stop}. ${s.recipient}`).join(", ")); // après l'ajout, qui pose un nom par défaut
      }
    }
    if (depot) {
      const el = document.createElement("span");
      el.className = "map-depot";
      el.textContent = t("map.depot");
      markers.push(new lib.Marker({ element: el }).setLngLat([depot.lon, depot.lat]).addTo(map));
      seenAll.push([depot.lon, depot.lat]);
    }
    const fill = (id: string, features: Feature[]) => map.getSource<GeoJSONSource>(id)?.setData({ type: "FeatureCollection", features });
    fill("areas", areas);
    fill("dots", dots);
    fill("tour", path && path.length > 1 ? [feature({ type: "LineString", coordinates: path }, { color: tours[0]?.color ?? "#fff" })] : []);
    const tap = (e: MapLayerMouseEvent) => { const id = e.features?.[0]?.properties.next; if (id) pick(id); };
    map.on("click", "dots", tap);
    // Recadrer en changeant de porteur ou quand de nouveaux points arrivent, pas à chaque réglage
    const frame = `${view}:${total}:${depot?.address ?? ""}`;
    if (framed.current !== frame && seenAll.length) {
      framed.current = frame;
      map.fitBounds(seenAll.reduce((b, p) => b.extend(p), new lib.LngLatBounds()), { padding: 48, maxZoom: 16, animate: false });
    }
    return () => { map.off("click", "dots", tap); markers.forEach((m) => m.remove()); };
  }, [ready, tours, numbered, path, depot, picked, pick, view, total, t]);

  return <div ref={box} className="map" />;
}
