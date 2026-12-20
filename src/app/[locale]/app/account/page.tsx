import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { canManageTeam, getUser, requireTenant } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { FREE_SUBSCRIBERS, monthlyCost } from "@/lib/pricing";
import { removeMember, revokeInvite } from "@/lib/actions/team";
import { InviteForm } from "@/components/InviteForm";
import { initials } from "@/lib/initials";

export default async function Account({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  const me = await getUser();
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const supabase = await createClient();
  const [active, members, invites] = await Promise.all([
    supabase.from("subscribers").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("status", "active"),
    supabase.from("memberships").select("user_id, role, profiles(email, first_name)").eq("tenant_id", tenant.id).order("created_at"),
    canManageTeam(role) ? supabase.from("invitations").select("id, email, role, expires_at").eq("tenant_id", tenant.id).is("accepted_at", null) : Promise.resolve({ data: [] as Array<{ id: string; email: string; role: string; expires_at: string }> }),
  ]);
  const n = active.count ?? 0;
  const next = monthlyCost(n);
  const manage = canManageTeam(role);
  return (
    <>
      <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.account")}</h1>
      <p className="lead">{t("acc.lead")}</p>
      <div className="duo">
        <section className="box">
          <div className="row between"><h2>{t("acc.sub")}</h2><span className="tag active">{n <= FREE_SUBSCRIBERS ? t("acc.freePlan") : t("acc.payg")}</span></div>
          <div className="facts">
            <div className="fact"><span className="s">{t("acc.activeMonth")}</span><b>{f.number(n)}</b></div>
            <div className="fact"><span className="s">{t("acc.nextInvoice")}</span><b>{f.number(next, { style: "currency", currency: "EUR" })}</b></div>
          </div>
        </section>
        <section className="box">
          <h2>{t("acc.invoices")}</h2>
          <p className="note">{t("acc.noInvoices")}</p>
        </section>
      </div>
      <section className="box">
        <h2>{t("acc.team")}</h2>
        <div className="list">
          {(members.data ?? []).map((mb) => {
            const p = (Array.isArray(mb.profiles) ? mb.profiles[0] : mb.profiles) as { email: string; first_name: string | null } | null;
            const label = p?.first_name || p?.email || "?";
            return (
              <div className="li" key={mb.user_id}>
                <span className="av">{initials(label)}</span>
                <span style={{ flex: 1 }}><b>{label} {mb.user_id === me?.id ? t("acc.you") : ""}</b><br /><span className="s">{p?.email}</span></span>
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
              <span style={{ flex: 1 }}><b>{iv.email}</b><br /><span className="s">{f.dateTime(new Date(iv.expires_at), { dateStyle: "medium" })}</span></span>
              <span className="tag">{t(`role.${iv.role}`)}</span><span className="tag pending">{t("acc.pending")}</span>
              <form action={revokeInvite}><input type="hidden" name="id" value={iv.id} /><input type="hidden" name="locale" value={locale} /><button className="ghost danger" type="submit">{t("acc.revoke")}</button></form>
            </div>
          ))}
        </div>
        {manage && <InviteForm />}
        <span className="note">{t("acc.ownerOnly")}</span>
      </section>
    </>
  );
}
