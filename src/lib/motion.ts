"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";
const subscribe = (cb: () => void) => {
  const m = window.matchMedia(QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

/** Vrai si la personne a demandé moins d'animations dans les réglages de son appareil. */
export const useReducedMotion = () => useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);

/** Nombre qui rejoint sa cible en douceur. Repart de la valeur affichée si la cible change en route. */
export function useTween(target: number, ms = 600): number {
  const reduced = useReducedMotion();
  const [value, setValue] = useState(target);
  const shown = useRef(target);
  useEffect(() => {
    const from = shown.current;
    if (from === target) return;
    const start = performance.now();
    let id = requestAnimationFrame(function tick(now) {
      const p = reduced ? 1 : Math.min(1, Math.max(0, now - start) / ms);
      shown.current = p === 1 ? target : from + (target - from) * (1 - (1 - p) ** 4);
      setValue(shown.current);
      if (p < 1) id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [target, ms, reduced]);
  return reduced ? target : value;
}

/** Suit la présence d'un élément à l'écran. */
export function useInView<T extends Element>(threshold = 0.3) {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [threshold]);
  return [ref, inView] as const;
}
