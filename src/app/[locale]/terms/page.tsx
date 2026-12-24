import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { SitePage } from "@/components/SitePage";

// Page d'attente : le texte des conditions doit venir d'un juriste.
export default async function Terms({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = await getTranslations({ locale, namespace: "legal" });
  return <SitePage locale={locale} title={t("termsTitle")} lead={t("termsSoon")} />;
}
