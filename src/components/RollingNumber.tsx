import type { CSSProperties } from "react";

/** Nombre déjà mis en forme dont les chiffres montent l'un après l'autre (CSS seul). Les lecteurs d'écran lisent le nombre entier. */
export function RollingNumber({ text, delay = 0 }: { text: string; delay?: number }) {
  return (
    <>
      <span className="sr">{text}</span>
      <span className="roll" aria-hidden="true" style={{ "--d": `${delay}ms` } as CSSProperties}>
        {[...text].map((c, i) => <span key={i} style={{ "--i": i } as CSSProperties}>{c}</span>)}
      </span>
    </>
  );
}
