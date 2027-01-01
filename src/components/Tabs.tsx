"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";

// « Mon compte » est dans le menu de droite (AccountMenu) : ici, seulement le travail du média.
const TABS = [["dash", ""], ["reports", "/reports"], ["subs", "/subscribers"], ["requests", "/requests"], ["mailings", "/mailings"], ["offers", "/offers"], ["brand", "/brand"], ["paywall", "/paywall"], ["pass", "/pass"]] as const;

/** Onglets des options, avec ce qui reste à traiter ; null cache l'onglet (média sans l'option). */
export function Tabs({ requests, mailings, pass }: { requests: number | null; mailings: number | null; pass: number | null }) {
  const t = useTranslations();
  const locale = useLocale();
  const path = usePathname();
  const todo: Partial<Record<(typeof TABS)[number][0], number | null>> = { requests, mailings, pass };
  const base = `/${locale}/app`;
  const nav = useRef<HTMLElement>(null);

  // Sur petit écran la barre défile : l'onglet de la page ouverte doit rester visible
  useEffect(() => {
    const el = nav.current;
    const cur = el?.querySelector<HTMLElement>("[aria-current=page]");
    if (el && cur) el.scrollLeft = cur.offsetLeft - (el.clientWidth - cur.offsetWidth) / 2;
  }, [path]);

  return (
    <nav className="tabs" aria-label="Menu" ref={nav}>
      {TABS.filter(([k]) => todo[k] !== null).map(([k, p]) => {
        const href = base + p;
        const n = todo[k];
        const cur = p === "" ? path === base : path.startsWith(href);
        return (
          <Link key={k} className="st" href={href} aria-current={cur ? "page" : undefined}>
            {t(`nav.${k}`)}
            {!!n && <><span className="st-n" aria-hidden="true">{n > 99 ? "99+" : n}</span><span className="sr"> ({t(k === "mailings" ? "mailing.count" : k === "pass" ? "pass.count" : "req.count", { n })})</span></>}
          </Link>
        );
      })}
    </nav>
  );
}
