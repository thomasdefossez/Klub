import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { getUser, requireTenant } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { FREE_SUBSCRIBERS } from "@/lib/pricing";
import { initials } from "@/lib/initials";
import { periodBounds } from "@/lib/dates";

export default async function Dashboard({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant } = await requireTenant(locale);
  const user = await getUser();
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const supabase = await createClient();
  const { monthStart, d30 } = periodBounds();
  const [active, cancelled, pays, latest] = await Promise.all([
    supabase.from("subscribers").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("status", "active"),
    supabase.from("audit_log").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("action", "subscriber.cancelled").gte("at", d30),
    supabase.from("payments").select("amount_cents").eq("tenant_id", tenant.id).eq("status", "paid").gte("paid_at", monthStart),
    supabase.from("subscribers").select("id, email, first_name, last_name, status, created_at").eq("tenant_id", tenant.id).order("created_at", { ascending: false }).limit(5),
  ]);
  const n = active.count ?? 0;
  const revenue = (pays.data ?? []).reduce((a, p) => a + p.amount_cents, 0) / 100;
  const first = (user?.user_metadata?.first_name as string | undefined) ?? "";
  const used = Math.min(100, Math.round((n / FREE_SUBSCRIBERS) * 100));
  return (
    <>
      <div className="row between">
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("dash.hello", { name: first, brand: tenant.name })}</h1>
        {tenant.onboarding_step < 3 && <Link className="ghost" href={`/${locale}/onboarding`}>{t("dash.finish")}</Link>}
      </div>
      <div className="kpis">
        <div className="kpi"><span className="s">{t("dash.active")}</span><b>{f.number(n)}</b></div>
        <div className="kpi"><span className="s">{t("dash.revenue")}</span><b>{f.number(revenue, { style: "currency", currency: "EUR", maximumFractionDigits: 0 })}</b></div>
        <div className="kpi y"><span className="s" style={{ color: "var(--ink)" }}>{t("dash.churn")}</span><b>{f.number(cancelled.count ?? 0)}</b></div>
      </div>
      <div className="duo">
        <section className="box">
          <div className="row between"><h2>{t("dash.latest")}</h2><Link className="ghost" href={`/${locale}/app/subscribers`}>{t("dash.seeAll")}</Link></div>
          {latest.data?.length ? (
            <div className="list">
              {latest.data.map((s) => (
                <Link key={s.id} className="li" href={`/${locale}/app/subscribers/${s.id}`}>
                  <span className="av">{initials([s.first_name, s.last_name].filter(Boolean).join(" ") || s.email)}</span>
                  <span style={{ flex: 1 }}><b>{[s.first_name, s.last_name].filter(Boolean).join(" ") || s.email}</b><br /><span className="s">{f.dateTime(new Date(s.created_at), { dateStyle: "medium" })}</span></span>
                  <span className={`tag ${s.status}`}>{t(`subs.status.${s.status}`)}</span>
                </Link>
              ))}
            </div>
          ) : <p className="note">{t("dash.empty")}</p>}
        </section>
        <section className="box">
          <h2>{t("dash.plan")}</h2>
          <span className="s">{t("dash.gauge", { n: f.number(n), free: f.number(FREE_SUBSCRIBERS) })}</span>
          <div className="gauge"><i style={{ width: `${used}%` }} /></div>
          <span className="note">{n <= FREE_SUBSCRIBERS ? t("dash.left", { n: f.number(FREE_SUBSCRIBERS - n) }) : t("dash.over")}</span>
        </section>
      </div>
    </>
  );
}
