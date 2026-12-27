import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { localeFullNames, locales, type Locale } from "@/i18n/routing";

/** « Mon compte » : langue de l'espace média. Le choix est retenu par le proxy (cookie NEXT_LOCALE). */
export async function LanguageCard({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale });
  return (
    <section className="box" id="language">
      <div><h2>{t("common.language")}</h2><p className="hint">{t("acc.langLead")}</p></div>
      <div className="chips" role="group" aria-label={t("common.language")}>
        {locales.map((l) => (
          <Link key={l} className="chip" href={`/${l}/app/account`} lang={l} hrefLang={l} aria-current={l === locale ? "true" : undefined} prefetch={false} scroll={false}>{localeFullNames[l]}</Link>
        ))}
      </div>
    </section>
  );
}
