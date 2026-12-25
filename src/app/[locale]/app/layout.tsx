import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { getUser, requireTenant } from "@/lib/dal";
import { hasOption } from "@/lib/options";
import { openReports } from "@/lib/mailings";
import { openRequests } from "@/lib/requests";
import { isEditor } from "@/lib/editor";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "../(auth)/actions";
import { Tabs } from "@/components/Tabs";
import { AccountMenu } from "@/components/AccountMenu";
import { Logo } from "@/components/Logo";
import { initials } from "@/lib/initials";

export default async function AppLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant } = await requireTenant(locale);
  const supabase = await createClient();
  const [editor, requests, mailings, institutions, { data: status }] = await Promise.all([isEditor(), openRequests(tenant.id), openReports(tenant.id), hasOption(tenant.id, "institutions"), supabase.from("tenants").select("suspended_at").eq("id", tenant.id).maybeSingle()]);
  const user = await getUser();
  const name = (user?.user_metadata?.first_name as string | undefined)?.trim() ?? "";
  const t = await getTranslations({ locale, namespace: "common" });
  return (
    <div className="wrap">
      <header className="top">
        <Logo href={`/${locale}/app`} />
        <Tabs requests={requests} mailings={mailings} institutions={institutions ? 0 : null} />
        <AccountMenu name={name} initials={initials(name || user?.email || tenant.name)} editor={editor}>
          <form action={signOut}><input type="hidden" name="locale" value={locale} /><button type="submit">{t("signOut")}</button></form>
        </AccountMenu>
      </header>
      <main className="stack" style={{ marginTop: 28 }}>
        {status?.suspended_at && <p className="msg err" role="status">{t("suspended")}</p>}
        {children}
      </main>
    </div>
  );
}
