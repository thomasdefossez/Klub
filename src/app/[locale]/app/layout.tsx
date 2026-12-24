import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { requireTenant } from "@/lib/dal";
import { openRequests } from "@/lib/requests";
import { isEditor } from "@/lib/editor";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "../(auth)/actions";
import { Tabs } from "@/components/Tabs";
import { LangSwitch } from "@/components/LangSwitch";
import { Logo } from "@/components/Logo";

export default async function AppLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant } = await requireTenant(locale);
  const supabase = await createClient();
  const [editor, requests, { data: status }] = await Promise.all([isEditor(), openRequests(tenant.id), supabase.from("tenants").select("suspended_at").eq("id", tenant.id).maybeSingle()]);
  const t = await getTranslations({ locale, namespace: "common" });
  return (
    <div className="wrap">
      <header className="top">
        <Logo href={`/${locale}/app`} />
        <Tabs requests={requests} />
        <div className="row">
          {editor && <Link className="ghost" href={`/${locale}/admin`}>Éditeur</Link>}
          <LangSwitch />
          <form action={signOut}><input type="hidden" name="locale" value={locale} /><button className="ghost" type="submit">{t("signOut")}</button></form>
        </div>
      </header>
      <main className="stack" style={{ marginTop: 28 }}>
        {status?.suspended_at && <p className="msg err" role="status">{t("suspended")}</p>}
        {children}
      </main>
    </div>
  );
}
