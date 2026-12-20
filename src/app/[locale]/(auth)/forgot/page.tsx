import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { LangSwitch } from "@/components/LangSwitch";
import { Logo } from "@/components/Logo";
import { ForgotForm } from "../AuthForms";

export default async function Page({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ e?: string }> }) {
  const { locale } = await params;
  const { e } = await searchParams;
  if (!isLocale(locale)) notFound();
  const t = await getTranslations({ locale, namespace: "auth" });
  return (
    <div className="wrap">
      <header className="top"><Logo href={`/${locale}`} /><LangSwitch /></header>
      <main className="stack" style={{ marginTop: 36, maxWidth: 560 }}>
        <h1>{t("forgotTitle")}</h1>
        <p className="lead">{t("forgotLead")}</p>
        <ForgotForm expired={e === "1"} />
      </main>
    </div>
  );
}
