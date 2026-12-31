import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { canManageTeam, getUser, requireTenant } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { hasOption } from "@/lib/options";
import { superpdpOpen } from "@/lib/superpdp";
import { getPricing } from "@/lib/pricing-server";
import { removeMember, revokeInvite } from "@/lib/actions/team";
import { AdviceCard } from "@/components/AdviceCard";
import { AssistantCard } from "@/components/AssistantCard";
import { CompanyForm } from "@/components/CompanyForm";
import { EInvoicingCard } from "@/components/EInvoicingCard";
import { AccountBilling } from "@/components/AccountBilling";
import { McpCard } from "@/components/McpCard";
import { PayPalCard } from "@/components/PayPalCard";
import { paypalOpen } from "@/lib/paypal";
import { StancerCard } from "@/components/StancerCard";
import { stancerOpen } from "@/lib/stancer";
import { LanguageCard } from "@/components/LanguageCard";
import { InviteForm } from "@/components/InviteForm";
import { initials } from "@/lib/initials";

const NOTICES = ["method", "methodError", "on", "stop", "keep"] as const;

export default async function Account({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ n?: string | string[]; pdp?: string | string[] }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  const me = await getUser();
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const supabase = await createClient();
  const [active, members, invites, pricing, tenantQ, einvoicing, assistant, paypal, stancer] = await Promise.all([
    supabase.from("subscribers").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("status", "active"),
    supabase.from("memberships").select("user_id, role, profiles(email, first_name)").eq("tenant_id", tenant.id).order("created_at"),
    canManageTeam(role) ? supabase.from("invitations").select("id, email, role, expires_at").eq("tenant_id", tenant.id).is("accepted_at", null) : Promise.resolve({ data: [] as Array<{ id: string; email: string; role: string; expires_at: string }> }),
    getPricing(),
    supabase.from("tenants").select("suspended_at, legal_name, siren, vat_number").eq("id", tenant.id).maybeSingle(),
    canManageTeam(role) && superpdpOpen(),
    hasOption(tenant.id, "assistant"),
    canManageTeam(role) && paypalOpen(),
    canManageTeam(role) && stancerOpen(),
  ]);
  const { n, pdp } = await searchParams;
  const notice = NOTICES.find((x) => x === n);
  const manage = canManageTeam(role);
  const jumps: [string, string][] = [
    ["billing", t("acc.jumpBilling")], ...(stancer ? [["stancer", "Stancer"] as [string, string]] : []), ...(paypal ? [["paypal", "PayPal"] as [string, string]] : []), ...(einvoicing ? [["einvoicing", t("einv.title")] as [string, string]] : []),
    ...(assistant ? [["assistant", t("assistSet.title")] as [string, string]] : []), ["mcp", t("mcp.title")], ["team", t("acc.team")], ...(manage ? ([["company", t("acc.jumpCompany")], ["advice", t("advice.card.title")]] as [string, string][]) : []), ["language", t("common.language")],
  ];
  return (
    <>
      <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.account")}</h1>
      <p className="lead">{t("acc.lead")}</p>
      {notice && <p className={`msg ${notice === "methodError" ? "err" : ""}`} role="status">{t(`opt.notice.${notice}`)}</p>}
      <nav className="chips" aria-label={t("acc.jump")}>
        {jumps.map(([id, label]) => <a key={id} className="chip" href={`#${id}`}>{label}</a>)}
      </nav>
      <AccountBilling tenantId={tenant.id} locale={locale} active={active.count ?? 0} pricing={pricing} suspended={!!tenantQ.data?.suspended_at} owner={role === "owner"} team={manage}
        main={
          <>
            {stancer && <StancerCard tenantId={tenant.id} owner={role === "owner"} locale={locale} />}
            {paypal && <PayPalCard tenantId={tenant.id} owner={role === "owner"} locale={locale} />}
            {manage && <EInvoicingCard tenantId={tenant.id} owner={role === "owner"} locale={locale} result={pdp} />}
            <AssistantCard tenantId={tenant.id} role={role} locale={locale} />
            <McpCard tenantId={tenant.id} manage={manage} locale={locale} />
          </>
        }
        side={
          <>
            <section className="box" id="team">
              <h2>{t("acc.team")}</h2>
              <div className="list">
                {(members.data ?? []).map((mb) => {
                  const p = (Array.isArray(mb.profiles) ? mb.profiles[0] : mb.profiles) as { email: string; first_name: string | null } | null;
                  const label = p?.first_name || p?.email || "?";
                  return (
                    <div className="li" key={mb.user_id}>
                      <span className="av">{initials(label)}</span>
                      <span style={{ flex: "1 1 180px", overflowWrap: "anywhere" }}><b>{label} {mb.user_id === me?.id ? t("acc.you") : ""}</b><br /><span className="s">{p?.email}</span></span>
                      <span className="tag">{t(`role.${mb.role}`)}</span>
                      {manage && mb.role !== "owner" && mb.user_id !== me?.id && (
                        <form action={removeMember}><input type="hidden" name="user" value={mb.user_id} /><input type="hidden" name="locale" value={locale} /><button className="ghost danger" type="submit">{t("acc.remove")}</button></form>
                      )}
                    </div>
                  );
                })}
                {(invites.data ?? []).map((iv) => (
                  <div className="li" key={iv.id}>
                    <span className="av" style={{ background: "var(--yel)" }}>{initials(iv.email)}</span>
                    <span style={{ flex: "1 1 180px", overflowWrap: "anywhere" }}><b>{iv.email}</b><br /><span className="s">{f.dateTime(new Date(iv.expires_at), { dateStyle: "medium" })}</span></span>
                    <span className="tag">{t(`role.${iv.role}`)}</span><span className="tag pending">{t("acc.pending")}</span>
                    <form action={revokeInvite}><input type="hidden" name="id" value={iv.id} /><input type="hidden" name="locale" value={locale} /><button className="ghost danger" type="submit">{t("acc.revoke")}</button></form>
                  </div>
                ))}
              </div>
              {manage && <InviteForm />}
              <span className="note">{t("acc.ownerOnly")}</span>
            </section>
            {manage && (
              <section className="box" id="company">
                <div><h2>{t("company.title")}</h2><p className="hint">{t("company.lead")}</p></div>
                <CompanyForm initial={{ legal_name: tenantQ.data?.legal_name ?? "", siren: tenantQ.data?.siren ?? "", vat_number: tenantQ.data?.vat_number ?? "" }} />
              </section>
            )}
            {manage && <AdviceCard tenantId={tenant.id} locale={locale} />}
            <LanguageCard locale={locale} />
          </>
        }
      />
    </>
  );
}
