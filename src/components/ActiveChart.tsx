import type { CSSProperties } from "react";

const DRAW = 1100; // durée du tracé en ms

// Une seule courbe : abonnés actifs sur 6 mois. SVG rendu côté serveur, infobulle native au survol de chaque point,
// et un tableau masqué pour les lecteurs d'écran. La courbe se trace, chaque point apparaît quand le trait l'atteint (CSS seul).
export function ActiveChart({ points, label, monthFmt, numFmt }: { points: { at: Date; value: number }[]; label: string; monthFmt: (d: Date) => string; numFmt: (n: number) => string }) {
  const W = 640, H = 220, L = 64, R = 74, T = 16, B = 30;
  const max = Math.max(1, ...points.map((p) => p.value));
  const top = Math.ceil(max / 5) * 5 || 5;
  const x = (i: number) => L + (i * (W - L - R)) / (points.length - 1);
  const y = (v: number) => T + (1 - v / top) * (H - T - B);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  // Part du trait déjà parcourue à chaque point, puis l'instant où le trait y arrive (courbe de vitesse t(2 - t), voir .chart .line).
  const run = points.map((p, i) => (i ? Math.hypot(x(i) - x(i - 1), y(p.value) - y(points[i - 1].value)) : 0));
  const total = run.reduce((a, b) => a + b, 0) || 1;
  const reach = (i: number) => Math.round(DRAW * (1 - Math.sqrt(Math.max(0, 1 - run.slice(0, i + 1).reduce((a, b) => a + b, 0) / total))));
  const last = points[points.length - 1];
  return (
    <figure className="chart" style={{ margin: 0, "--draw": `${DRAW}ms` } as CSSProperties}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} style={{ width: "100%", height: "auto", display: "block" }}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={W - R} y1={y(top * f)} y2={y(top * f)} stroke="#CFC4F5" strokeWidth={1} />
            <text x={L - 8} y={y(top * f) + 4} textAnchor="end" fontSize={11} fill="var(--mute)">{numFmt(Math.round(top * f))}</text>
          </g>
        ))}
        {points.map((p, i) => (
          <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--mute)">{monthFmt(p.at)}</text>
        ))}
        <path className="line" pathLength={1} d={path} fill="none" stroke="var(--ink)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <g key={i} className="pt" style={{ "--d": `${reach(i)}ms` } as CSSProperties}>
            <circle cx={x(i)} cy={y(p.value)} r={14} fill="transparent" />
            {i === points.length - 1 && <circle className="halo" cx={x(i)} cy={y(p.value)} r={4.5} fill="var(--pink)" />}
            <circle className="dot" cx={x(i)} cy={y(p.value)} r={4.5} fill="var(--pink)" stroke="#fff" strokeWidth={2} />
            <title>{`${monthFmt(p.at)} : ${numFmt(p.value)}`}</title>
          </g>
        ))}
        <text className="now" x={x(points.length - 1) + 10} y={y(last.value) + 4} fontSize={13} fontWeight={700} fill="var(--ink)">{numFmt(last.value)}</text>
      </svg>
      <table className="sr">
        <caption>{label}</caption>
        <tbody>{points.map((p, i) => <tr key={i}><th scope="row">{monthFmt(p.at)}</th><td>{p.value}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}
