import type { ReactNode } from "react";
import type { Locale } from "@/i18n/routing";
import { LangSwitch } from "@/components/LangSwitch";
import { Logo } from "@/components/Logo";
import { SiteFooter } from "@/components/SiteFooter";

/** Cadre des pages publiques secondaires : logo, langues, contenu, pied de page. */
export function SitePage({ locale, title, lead, children }: { locale: Locale; title: string; lead: string; children?: ReactNode }) {
  return (
    <div className="wrap site">
      <header className="top">
        <Logo href={`/${locale}`} />
        <LangSwitch />
      </header>
      <main className="stack">
        <h1>{title}</h1>
        <p className="lead">{lead}</p>
        {children}
      </main>
      <SiteFooter locale={locale} />
    </div>
  );
}
