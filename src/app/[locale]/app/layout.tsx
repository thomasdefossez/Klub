import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { requireTenant } from "@/lib/dal";
import { signOut } from "../(auth)/actions";
import { Tabs } from "@/components/Tabs";
import { LangSwitch } from "@/components/LangSwitch";
import { Logo } from "@/components/Logo";

export default async function AppLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireTenant(locale);
  const t = await getTranslations({ locale, namespace: "common" });
  return (
    <div className="wrap">
      <header className="top">
        <Logo href={`/${locale}/app`} />
        <Tabs />
        <div className="row">
          <LangSwitch />
          <form action={signOut}><input type="hidden" name="locale" value={locale} /><button className="ghost" type="submit">{t("signOut")}</button></form>
        </div>
      </header>
      <main className="stack" style={{ marginTop: 28 }}>{children}</main>
    </div>
  );
}
