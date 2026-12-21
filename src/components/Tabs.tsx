"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";

const TABS = [["dash", ""], ["subs", "/subscribers"], ["offers", "/offers"], ["brand", "/brand"], ["paywall", "/paywall"], ["account", "/account"]] as const;

export function Tabs() {
  const t = useTranslations("nav");
  const locale = useLocale();
  const path = usePathname();
  const base = `/${locale}/app`;
  return (
    <nav className="tabs" aria-label="Menu">
      {TABS.map(([k, p]) => {
        const href = base + p;
        const cur = p === "" ? path === base : path.startsWith(href);
        return <Link key={k} className="st" href={href} aria-current={cur ? "page" : undefined}>{t(k)}</Link>;
      })}
    </nav>
  );
}
