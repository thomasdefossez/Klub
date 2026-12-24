"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { localeFullNames, type Locale } from "@/i18n/routing";

/** Menu de la personne connectée, à droite de la barre. `children` : le formulaire de déconnexion (action serveur). */
export function AccountMenu({ name, initials, editor, children }: { name: string; initials: string; editor: boolean; children: React.ReactNode }) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const path = usePathname();
  const ref = useRef<HTMLDetailsElement>(null);
  const account = `/${locale}/app/account`;
  const here = path.startsWith(account);
  const close = () => ref.current?.removeAttribute("open");

  // Se ferme au clic à côté, avec Échap, ou quand le clavier sort du menu
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const outside = (e: Event) => { if (!el.contains(e.target as Node)) el.open = false; };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !el.open) return;
      el.open = false;
      el.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", esc);
    };
  }, []);

  return (
    <details className="me" ref={ref}>
      <summary className={here ? "on" : undefined} aria-label={name ? `${t("nav.menu")} : ${name}` : t("nav.menu")}>
        <span className="av" aria-hidden="true">{initials}</span>
        {name && <span className="me-name">{name}</span>}
        <svg width="12" height="8" viewBox="0 0 12 8" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M1.5 1.5 6 6l4.5-4.5" /></svg>
      </summary>
      <div className="me-panel">
        <Link href={account} onClick={close} aria-current={here ? "page" : undefined}>{t("nav.account")}</Link>
        <Link href={`${account}#language`} onClick={close}><span>{t("common.language")}</span><span className="s">{localeFullNames[locale]}</span></Link>
        {editor && <Link href={`/${locale}/admin`} onClick={close}>Espace éditeur</Link>}
        {children}
      </div>
    </details>
  );
}
