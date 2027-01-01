"use client";
import { useState, type CSSProperties } from "react";
import { PlayWhenSeen } from "@/components/PlayWhenSeen";

export type ChartProps = {
  kind: "line" | "bars" | "share";
  label: string;
  series: { name: string; color: string; values: (number | null)[]; texts: string[]; total: number | null; totalText: string }[];
  months: { short: string; long: string }[];
  ticks: { at: number; text: string }[];
  /** le dernier mois est en cours : dessiné plus clair */
  partial: boolean;
  ongoing: string;
};

const W = 520, H = 230, L = 68, R = 16, T = 12, B = 30;
const DRAW = 1100;

/** Courbes, barres empilées ou parts. Dessiné côté serveur, animé en CSS seul ; le survol (ou le doigt) montre les chiffres du mois. */
export function ReportChart(p: ChartProps) {
  return (
    <PlayWhenSeen>
      <figure className={`chart rep-${p.kind}`} style={{ margin: 0, "--draw": `${DRAW}ms` } as CSSProperties}>
        {p.kind === "share" ? <Shares {...p} /> : <Plot {...p} />}
        <div className="sr"><table>
          <caption>{p.label}</caption>
          {p.kind === "share"
            ? <tbody>{p.series.map((s) => <tr key={s.name}><th scope="row">{s.name}</th><td>{s.totalText}</td></tr>)}</tbody>
            : <>
              <thead><tr><td />{p.series.map((s) => <th key={s.name} scope="col">{s.name}</th>)}</tr></thead>
              <tbody>{p.months.map((m, i) => <tr key={m.long}><th scope="row">{m.long}</th>{p.series.map((s) => <td key={s.name}>{s.texts[i]}</td>)}</tr>)}</tbody>
            </>}
        </table></div>
      </figure>
    </PlayWhenSeen>
  );
}

function Shares({ series }: ChartProps) {
  const max = Math.max(...series.map((s) => s.total ?? 0)) || 1;
  return (
    <div className="shares" aria-hidden="true">
      {series.map((s, i) => (
        <div key={s.name}>
          <span>{s.name}</span><b>{s.totalText}</b>
          <i><i className="bar" style={{ width: `${Math.max(1, ((s.total ?? 0) / max) * 100)}%`, background: s.color, "--d": `${i * 90}ms` } as CSSProperties} /></i>
        </div>
      ))}
    </div>
  );
}

function Plot({ kind, label, series, months, ticks, partial, ongoing }: ChartProps) {
  const [at, setAt] = useState<number | null>(null);
  const lo = ticks[0].at, hi = ticks[ticks.length - 1].at;
  const n = months.length;
  const band = (W - L - R) / n;
  const x = (i: number) => (kind === "bars" ? L + band * (i + 0.5) : L + 8 + (i * (W - L - R - 16)) / Math.max(1, n - 1));
  const y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const width = Math.min(24, band * 0.62);
  const every = Math.ceil(n / 6); // six mois écrits au plus : lisibles sur téléphone
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const step = kind === "bars" ? band : (W - L - R - 16) / Math.max(1, n - 1);
    setAt(Math.max(0, Math.min(n - 1, kind === "bars" ? Math.floor((px - L) / step) : Math.round((px - L - 8) / step))));
  };
  return (
    <>
      {series.length > 1 && <div className="legend" aria-hidden="true">{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>}
      <div className="plot">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
          {ticks.map((k) => (
            <g key={k.at}>
              <line x1={L} x2={W - R} y1={y(k.at)} y2={y(k.at)} stroke={k.at === 0 ? "#8A84A0" : "#E3DCF8"} strokeWidth={1} />
              <text x={L - 8} y={y(k.at) + 4} textAnchor="end" fontSize={12} fill="var(--mute)">{k.text}</text>
            </g>
          ))}
          {months.map((m, i) => (n - 1 - i) % every === 0 && <text key={m.long} x={x(i)} y={H - 8} textAnchor={kind === "line" && i === n - 1 && n > 1 ? "end" : "middle"} fontSize={12} fill="var(--mute)">{m.short}</text>)}
          {at !== null && kind === "line" && <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} stroke="var(--ink)" strokeWidth={1} />}
          {kind === "bars" ? months.map((m, i) => <Column key={m.long} {...{ i, series, x: x(i), y, width, faded: partial && i === n - 1, dim: at !== null && at !== i }} />) : series.map((s) => {
            // Un mois sans valeur coupe le trait au lieu de le faire tomber à zéro
            const d = s.values.map((v, i) => (v === null ? "" : `${i && s.values[i - 1] !== null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)).join(" ");
            const last = s.values.findLastIndex((v) => v !== null);
            return (
              <g key={s.name}>
                <path className="line" pathLength={1} d={d} fill="none" stroke={s.color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
                {last >= 0 && <circle className="dot" style={{ "--d": `${DRAW - 100}ms` } as CSSProperties} cx={x(last)} cy={y(s.values[last]!)} r={4.5} fill={s.color} stroke="#fff" strokeWidth={2} />}
                {at !== null && s.values[at] !== null && <circle cx={x(at)} cy={y(s.values[at]!)} r={4.5} fill={s.color} stroke="#fff" strokeWidth={2} />}
              </g>
            );
          })}
        </svg>
        {at !== null && (
          <div className="tip" aria-hidden="true" style={at < n / 2 ? { left: `${(x(at) / W) * 100 + 3}%` } : { right: `${(1 - x(at) / W) * 100 + 3}%` }}>
            <b>{months[at].long}</b>
            {series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{series.length > 1 && <>{s.name} </>}<b>{s.texts[at]}</b></span>)}
            {partial && at === n - 1 && <span>{ongoing}</span>}
          </div>
        )}
      </div>
    </>
  );
}

function Column({ i, series, x, y, width, faded, dim }: { i: number; series: ChartProps["series"]; x: number; y: (v: number) => number; width: number; faded: boolean; dim: boolean }) {
  const values = series.map((s) => s.values[i] ?? 0);
  const parts = series.map((s, n) => {
    const v = values[n];
    const from = values.slice(0, n).reduce((a, w) => (w < 0 === v < 0 ? a + w : a), 0); // ce qui est déjà empilé du même côté du zéro
    return { s, v, a: y(Math.max(from, from + v)), b: y(Math.min(from, from + v)) };
  }).filter((p) => p.v);
  const tops = { up: parts.findLast((p) => p.v > 0), down: parts.findLast((p) => p.v < 0) };
  return (
    <g className="bar" opacity={dim ? 0.45 : faded ? 0.55 : 1} style={{ "--d": `${i * 40}ms`, transformOrigin: `0 ${y(0)}px` } as CSSProperties}>
      {parts.map((p) => {
        const h = Math.max(1.5, p.b - p.a - (p === tops.up || p === tops.down ? 0 : 2)); // 2 px de blanc entre deux morceaux
        const r = Math.min(4, h, width / 2), l = x - width / 2, e = x + width / 2;
        const end = p === tops.up ? "up" : p === tops.down ? "down" : null; // seul le bout de la barre est arrondi
        const top = p.v < 0 ? p.a : p.b - h, low = top + h;
        const d = end === "up" ? `M${l},${low}V${top + r}Q${l},${top} ${l + r},${top}H${e - r}Q${e},${top} ${e},${top + r}V${low}Z`
          : end === "down" ? `M${l},${top}V${low - r}Q${l},${low} ${l + r},${low}H${e - r}Q${e},${low} ${e},${low - r}V${top}Z`
          : `M${l},${low}V${top}H${e}V${low}Z`;
        return <path key={p.s.name} d={d} fill={p.s.color} />;
      })}
    </g>
  );
}
