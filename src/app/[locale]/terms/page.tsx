import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { TERMS } from "@/content/legal";
import { isLocale } from "@/i18n/routing";
import { LegalPage } from "@/components/LegalPage";

export default async function Terms({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = await getTranslations({ locale, namespace: "legal" });
  return <LegalPage locale={locale} title={t("termsTitle")} doc={TERMS} />;
}
