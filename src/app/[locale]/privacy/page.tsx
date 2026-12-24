import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { SitePage } from "@/components/SitePage";

// Page d'attente : la politique de confidentialité doit venir d'un juriste. La liste ne dit que ce que l'application fait déjà.
export default async function Privacy({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = await getTranslations({ locale, namespace: "legal" });
  return (
    <SitePage locale={locale} title={t("privacyTitle")} lead={t("privacySoon")}>
      <section className="box">
        <h2>{t("already")}</h2>
        <ul className="steps">
          {[t("fact1"), t("fact2"), t("fact3"), t("fact4")].map((f) => <li key={f}>{f}</li>)}
        </ul>
      </section>
    </SitePage>
  );
}
