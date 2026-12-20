import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { LangSwitch } from "@/components/LangSwitch";
import { Logo } from "@/components/Logo";
import { ResetForm } from "../AuthForms";

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = await getTranslations({ locale, namespace: "auth" });
  return (
    <div className="wrap">
      <header className="top"><Logo href={`/${locale}`} /><LangSwitch /></header>
      <main className="stack" style={{ marginTop: 36, maxWidth: 560 }}>
        <h1>{t("resetTitle")}</h1>
        <p className="lead">{t("resetLead")}</p>
        <ResetForm />
      </main>
    </div>
  );
}
