import { cookies } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { LangSwitch } from "@/components/LangSwitch";
import { Logo } from "@/components/Logo";
import { McpConsent } from "@/components/McpForms";
import { canEditSubscribers, canManageTeam, getMembership, getUser } from "@/lib/dal";
import { CLIENTS, PENDING_COOKIE, readPending } from "@/lib/mcp-rules";
import { createClient } from "@/lib/supabase/server";
import { LoginForm } from "../(auth)/AuthForms";

// Un assistant (Claude, ChatGPT) demande à lire les données du média : la personne se connecte si besoin, puis accepte ou refuse.
export default async function Connect({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = await getTranslations({ locale, namespace: "mcp" });
  const asked = readPending((await cookies()).get(PENDING_COOKIE)?.value);
  const user = await getUser();
  const m = user && (await getMembership());
  const client = asked && CLIENTS[asked.client];
  const { data } = m ? await (await createClient()).from("tenants").select("mcp_enabled").eq("id", m.tenant.id).maybeSingle() : { data: null };
  return (
    <div className="wrap">
      <header className="top"><Logo href={`/${locale}`} /><LangSwitch /></header>
      <main className="stack" style={{ marginTop: 36, maxWidth: 560 }}>
        <h1>{client ? t("askTitle", { name: client.name, brand: m?.tenant.name ?? "Klubo" }) : t("title")}</h1>
        {!client ? <p className="msg err" role="alert">{t("expired")}</p>
          : !user ? <><p className="lead">{t("loginFirst")}</p><LoginForm next="/connect" /></>
          : !m ? <p className="msg err" role="alert">{t("noTenant")}</p>
          : !data?.mcp_enabled ? (
            <>
              <p className="msg err" role="alert">{t(canManageTeam(m.role) ? "offManager" : "ask")}</p>
              {canManageTeam(m.role) && <div><Link className="btn" href={`/${locale}/app/account#mcp`}>{t("openAccount")}</Link></div>}
            </>
          ) : (
            <section className="box">
              <p className="hint">{t("askLead", { host: client.host, email: user.email ?? "" })}</p>
              <McpConsent tenant={m.tenant.id} name={client.name} invoices={canEditSubscribers(m.role)} />
            </section>
          )}
      </main>
    </div>
  );
}
