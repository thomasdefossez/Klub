"use client";
import { useEffect, useRef, type ReactNode } from "react";

/** Retient les animations CSS de son contenu tant qu'il est hors de l'écran (sur téléphone, la courbe est sous les chiffres).
 *  Sans JavaScript, rien n'est retenu : le contenu reste visible. */
export function PlayWhenSeen({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => {
      el.toggleAttribute("data-wait", !e.isIntersecting);
      if (e.isIntersecting) io.disconnect(); // une seule fois
    }, { threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <div ref={ref}>{children}</div>;
}
