"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";

// « Mon compte » est dans le menu de droite (AccountMenu) : ici, seulement le travail du média.
const TABS = [["dash", ""], ["subs", "/subscribers"], ["requests", "/requests"], ["offers", "/offers"], ["brand", "/brand"], ["paywall", "/paywall"]] as const;

/** `requests` : demandes à traiter, ou null pour cacher l'onglet (média sans l'option « tickets ») */
export function Tabs({ requests }: { requests: number | null }) {
  const t = useTranslations();
  const locale = useLocale();
  const path = usePathname();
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
      {TABS.filter(([k]) => k !== "requests" || requests !== null).map(([k, p]) => {
        const href = base + p;
        const cur = p === "" ? path === base : path.startsWith(href);
        return (
          <Link key={k} className="st" href={href} aria-current={cur ? "page" : undefined}>
            {t(`nav.${k}`)}
            {k === "requests" && !!requests && <><span className="st-n" aria-hidden="true">{requests > 99 ? "99+" : requests}</span><span className="sr"> ({t("req.count", { n: requests })})</span></>}
          </Link>
        );
      })}
    </nav>
  );
}
