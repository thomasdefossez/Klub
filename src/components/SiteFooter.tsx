import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";

/** Pied de page du site public de Klubo (accueil, outils, pages légales). Jamais sur les pages des médias. */
export async function SiteFooter({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "footer" });
  return (
    <footer className="foot">
      <span>Made in Paris with <span role="img" aria-label="love">❤️</span></span>
      <nav aria-label={t("label")}>
        <Link href={`/${locale}/tools`}>Goodies &amp; Tools</Link>
        <Link href={`/${locale}/terms`}>{t("terms")}</Link>
        <Link href={`/${locale}/privacy`}>{t("privacy")}</Link>
      </nav>
    </footer>
  );
}
