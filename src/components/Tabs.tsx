"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";

const TABS = [["dash", ""], ["subs", "/subscribers"], ["requests", "/requests"], ["offers", "/offers"], ["brand", "/brand"], ["paywall", "/paywall"], ["account", "/account"]] as const;

/** `requests` : demandes à traiter, ou null pour cacher l'onglet (média sans assistant ni demande) */
export function Tabs({ requests }: { requests: number | null }) {
  const t = useTranslations();
  const locale = useLocale();
  const path = usePathname();
  const base = `/${locale}/app`;
  return (
    <nav className="tabs" aria-label="Menu">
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
