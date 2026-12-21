import { getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isRecentRecovery } from "@/lib/recovery";
import { isLocale } from "@/i18n/routing";
import { LangSwitch } from "@/components/LangSwitch";
import { Logo } from "@/components/Logo";
import { ResetForm } from "../AuthForms";

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  // Page réservée aux sessions ouvertes par un lien « mot de passe oublié » récent
  const { data } = await (await createClient()).auth.getClaims();
  if (!isRecentRecovery(data?.claims)) redirect(`/${locale}/forgot?e=1`);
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
