import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { canEditOffers, getUser, requireTenant } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { initials } from "@/lib/initials";
import { subscriberName } from "@/lib/subscriber-name";
import { bounds, curveDates, type Figures } from "@/lib/dashboard";
import { launchList } from "@/lib/launch";
import { ActiveChart } from "@/components/ActiveChart";
import { LaunchList } from "@/components/LaunchList";
import { PlayWhenSeen } from "@/components/PlayWhenSeen";
import { RollingNumber } from "@/components/RollingNumber";
import { paypalOpen, paypalStatus } from "@/lib/paypal";
import { stancerOpen, stancerStatus } from "@/lib/stancer";
import { stripeLive } from "@/lib/server-env";

// Tableau de bord volontairement simple : 4 chiffres, 1 courbe, 3 alertes max, 5 derniers abonnés.
// Avant le lancement seulement, « Prêt à lancer ? » passe devant.
export default async function Dashboard({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  const user = await getUser();
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const supabase = await createClient();
  const { prevStart, prevSame, monthStart, now } = bounds();
  const dates = curveDates(now);
  const [figQ, listsQ, latestQ, brandQ, stripeQ, paypal, stancer] = await Promise.all([
    supabase.rpc("dashboard_figures", {
      p_tenant: tenant.id, p_now: now.toISOString(), p_month: monthStart.toISOString(), p_prev: prevStart.toISOString(),
      p_prev_same: prevSame.toISOString(), p_points: dates.map((d) => d.toISOString()),
    }),
    supabase.rpc("subscriber_list_counts", { p_tenant: tenant.id, p_month: monthStart.toISOString() }),
    supabase.from("subscribers").select("id, email, first_name, last_name, org_name, status, started_at, anonymized_at").eq("tenant_id", tenant.id).order("started_at", { ascending: false }).limit(5),
    supabase.from("brand_settings").select("logo_path").eq("tenant_id", tenant.id).maybeSingle(),
    supabase.from("stripe_accounts").select("charges_enabled").eq("tenant_id", tenant.id).eq("livemode", stripeLive()).maybeSingle(),
    paypalStatus(tenant.id),
    stancerStatus(tenant.id),
  ]);
  if (figQ.error || !figQ.data) throw new Error(`dashboard: ${figQ.error?.code ?? "empty"}`); // jamais de faux zéros
  const k = figQ.data as Figures;
  // Aujourd'hui : le même nombre que la tuile. Dans le passé, la base ne sait pas qui était suspendu.
  const points = dates.map((at, i) => ({ at, value: i === dates.length - 1 ? k.active : k.curve[i] }));
  const first = (user?.user_metadata?.first_name as string | undefined) ?? "";
  const eur = (v: number) => f.number(v, { style: "currency", currency: "EUR", maximumFractionDigits: 0 });

  const stripeOk = !!(stripeQ.data as { charges_enabled: boolean } | null)?.charges_enabled;
  const canPay = !!paypal?.ready || !!stancer?.ready || stripeOk;
  // Pour ceux qui peuvent agir : propriétaire et admins
  const launch = canEditOffers(role) && !stripeQ.error && !brandQ.error ? await launchList(tenant, { payment: canPay, page: !!brandQ.data }) : null;
  const others = launch ? [...((await stancerOpen()) ? [{ id: "stancer", name: "Stancer" }] : []), ...((await paypalOpen()) ? [{ id: "paypal", name: "PayPal" }] : [])] : [];

  // « À faire » : 3 alertes maximum, par ordre d'importance
  const todo: { text: string; href: string }[] = [];
  if (stancer?.broken) todo.push({ text: t("dash.todo.stancer"), href: `/${locale}/app/account#stancer` }); // plus aucune échéance ne part
  if (paypal?.broken) todo.push({ text: t("dash.todo.paypal"), href: `/${locale}/app/account#paypal` });
  if (!canPay && !launch) todo.push({ text: t("dash.todo.stripe"), href: `/${locale}/onboarding` });
  const failed = (listsQ.data as { failed: number } | null)?.failed ?? 0; // le même nombre que la liste ouverte par le lien
  if (failed > 0) todo.push({ text: t("dash.todo.failed", { n: failed }), href: `/${locale}/app/subscribers?list=failed` });
  if (!brandQ.data) {
    if (!launch) todo.push({ text: t("dash.todo.page"), href: `/${locale}/app/brand` });
  } else if (!(brandQ.data as { logo_path: string | null }).logo_path) todo.push({ text: t("dash.todo.logo"), href: `/${locale}/app/brand` });

  const tiles: { key: string; now: number; prev: number; fmt: (v: number) => string; upIsGood: boolean }[] = [
    { key: "active", now: k.active, prev: k.active_prev, fmt: (v) => f.number(v), upIsGood: true },
    { key: "fresh", now: k.fresh, prev: k.fresh_prev, fmt: (v) => f.number(v), upIsGood: true },
    { key: "churn", now: k.churn, prev: k.churn_prev, fmt: (v) => f.number(v), upIsGood: false },
    { key: "revenue", now: k.revenue / 100, prev: k.revenue_prev / 100, fmt: eur, upIsGood: true },
  ];

  return (
    <>
      <div className="row between">
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("dash.hello", { name: first, brand: tenant.name })}</h1>
        <div className="row">
          <Link className="ghost" href={`/${locale}/reader`}>{t("walk.open")}</Link>
          {!launch && tenant.onboarding_step < 3 && <Link className="ghost" href={`/${locale}/onboarding`}>{t("dash.finish")}</Link>}
        </div>
      </div>

      {launch && <LaunchList locale={locale} steps={launch} payHref={canPay && !stripeOk ? `/${locale}/app/account` : `/${locale}/onboarding`} settingUp={tenant.onboarding_step < 3} others={others} />}

      <div className="kpis">
        {tiles.map((x, i) => {
          const diff = x.now - x.prev;
          const pct = x.prev > 0 ? Math.round((diff / x.prev) * 100) : null;
          const good = diff === 0 ? null : (diff > 0) === x.upIsGood;
          return (
            <div className="kpi" key={x.key}>
              <span className="s">{t(`dash.k.${x.key}`)}</span>
              <b><RollingNumber text={x.fmt(x.now)} delay={i * 80} /></b>
              <span className={`trend ${good === null ? "" : good ? "up" : "down"}`}>
                <span aria-hidden="true">{diff > 0 ? "▲" : diff < 0 ? "▼" : "="}</span>{" "}
                {diff === 0 ? t("dash.same") : t("dash.vs", { d: pct !== null ? `${diff > 0 ? "+" : ""}${pct} %` : `${diff > 0 ? "+" : ""}${x.fmt(diff)}` })}
              </span>
            </div>
          );
        })}
      </div>

      <div className="cols">
        <div className="main">
          <section className="box">
            <h2>{t("dash.curve")}</h2>
            <PlayWhenSeen>
              <ActiveChart points={points} label={t("dash.curve")} monthFmt={(d) => f.dateTime(d, { month: "short" })} numFmt={(n) => f.number(n)} />
            </PlayWhenSeen>
          </section>
          {/* Rien à ajouter à « Prêt à lancer ? » : pas de « tout roule » juste en dessous */}
          {(!launch || todo.length > 0) && <section className="box">
            <h2>{t("dash.todoTitle")}</h2>
            {todo.length ? (
              <div className="list">
                {todo.slice(0, 3).map((x) => (
                  <Link key={x.text} className="li" href={x.href}><span aria-hidden="true">👉</span><span style={{ flex: 1, fontWeight: 700 }}>{x.text}</span><span aria-hidden="true">→</span></Link>
                ))}
              </div>
            ) : <p className="note">{t("dash.todo.none")}</p>}
          </section>}
        </div>
        <div className="side">
          <section className="box">
            <h2>{t("dash.latest")}</h2>
            {latestQ.data?.length ? (
              <div className="list">
                {latestQ.data.map((s) => (
                  <Link key={s.id} className="li" href={`/${locale}/app/subscribers/${s.id}`}>
                    <span className="av">{initials(subscriberName(s, t("subs.anon.name")))}</span>
                    <span style={{ flex: 1 }}><b>{subscriberName(s, t("subs.anon.name"))}</b><br /><span className="s">{f.dateTime(new Date(s.started_at), { dateStyle: "medium" })}</span></span>
                    <span className={`tag ${s.status}`}>{t(`subs.status.${s.status}`)}</span>
                  </Link>
                ))}
              </div>
            ) : <p className="note">{t("dash.empty")}</p>}
            {!!latestQ.data?.length && <div><Link className="ghost" href={`/${locale}/app/subscribers`}>{t("dash.seeAll")}</Link></div>}
          </section>
        </div>
      </div>
    </>
  );
}
