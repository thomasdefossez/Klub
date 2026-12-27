import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PRIVACY } from "@/content/legal";
import { isLocale } from "@/i18n/routing";
import { LegalPage } from "@/components/LegalPage";

export default async function Privacy({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = await getTranslations({ locale, namespace: "legal" });
  return <LegalPage locale={locale} title={t("privacyTitle")} doc={PRIVACY} />;
}
