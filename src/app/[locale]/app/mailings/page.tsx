import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { NewMailing, ReportButtons } from "@/components/MailingForms";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, requireTenant } from "@/lib/dal";
import { canDeliver, getCarriers } from "@/lib/delivery";
import { hasOption } from "@/lib/options";
import { parisDay } from "@/lib/options-rules";
import { createClient } from "@/lib/supabase/server";

const PER = 25;
type Report = { id: string; subscriber_id: string; recipient: string; line1: string; line2: string | null; postcode: string; city: string; country: string; mailings: { title: string } };

export default async function Mailings({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ p?: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { p } = await searchParams;
  const page = Math.max(1, Math.min(10000, parseInt(typeof p === "string" ? p : "1", 10) || 1));
  const { tenant, role } = await requireTenant(locale);
  if (!(await hasOption(tenant.id, "print"))) notFound();
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const edit = canEditSubscribers(role);
  const supabase = await createClient();
  const [{ data, count }, { data: open }, { count: paper }, carriers] = await Promise.all([
    supabase.from("mailings").select("id, title, ship_on, status, copies", { count: "exact" }).eq("tenant_id", tenant.id).order("ship_on", { ascending: false }).order("created_at", { ascending: false }).range((page - 1) * PER, page * PER - 1),
    supabase.from("mailing_lines").select("id, subscriber_id, recipient, line1, line2, postcode, city, country, mailings!inner(title)").eq("tenant_id", tenant.id).not("reported_at", "is", null).is("report_closed_at", null).order("reported_at").limit(PER),
    // Même retirée de la vente : ses abonnés reçoivent toujours leurs numéros
    supabase.from("offers").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("print", true),
    canDeliver(tenant.id, role).then(async (yes) => (yes ? (await getCarriers(tenant.id)).filter((c) => c.active) : null)),
  ]);
  // Portés par envoi ; le reste est posté
  const rounds = carriers && data?.length ? await supabase.from("mailing_rounds").select("mailing_id, copies").in("mailing_id", data.map((m) => m.id)) : null;
  if (rounds?.error) throw new Error(`mailing rounds: ${rounds.error.code}`);
  const carried = new Map<string, number>();
  for (const r of rounds?.data ?? []) carried.set(r.mailing_id, (carried.get(r.mailing_id) ?? 0) + r.copies);
  const reports = (open ?? []) as unknown as Report[];
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PER));
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.mailings")}</h1>
        <p className="hint">{t("mailing.lead")}</p>
      </div>
      <div className="cols">
        <div className="side">
          {!paper ? (
            <section className="box">
              <p style={{ margin: 0 }}>{t("mailing.noOffer")}</p>
              <div><Link className="btn" href={`/${locale}/app/offers?paper=1`}>{t("mailing.toOffers")}</Link></div>
            </section>
          ) : edit && (
            <section className="box">
              <h2>{t("mailing.new")}</h2>
              <NewMailing today={parisDay()} />
            </section>
          )}
          {carriers && (
            <section className="box">
              <div className="row between">
                <div style={{ flex: "1 1 260px" }}><h2>{t("delivery.title")}</h2><p className="hint">{carriers.length ? carriers.slice(0, 4).map((c) => c.name).join(", ") + (carriers.length > 4 ? "…" : "") : t("delivery.first")}</p></div>
                <Link className="ghost" href={`/${locale}/app/mailings/carriers`}>{t(carriers.length ? "delivery.manage" : "delivery.new")}</Link>
              </div>
            </section>
          )}
        </div>
        <div className="main">
          {reports.length > 0 && (
            <section className="box">
              <div><h2>{t("mailing.reports")}</h2><p className="hint">{t("mailing.reportsHelp")}{!!carriers?.length && ` ${t("delivery.reportNote")}`}</p></div>
              <div className="list">
                {reports.map((r) => (
                  <div className="li" key={r.id}>
                    <span className="ship-who"><Link href={`/${locale}/app/subscribers/${r.subscriber_id}`}><b>{r.recipient}</b></Link> · {r.mailings.title}<br /><span className="s">{[r.line1, r.line2, `${r.postcode} ${r.city}`, r.country !== "FR" && r.country].filter(Boolean).join(", ")}</span></span>
                    {edit && <ReportButtons id={r.id} name={r.recipient} />}
                  </div>
                ))}
              </div>
            </section>
          )}
          <section className="box">
            <h2>{t("mailing.history")}</h2>
            {data?.length ? (
              <div className="list">
                {data.map((m) => (
                  <Link key={m.id} className="li" href={`/${locale}/app/mailings/${m.id}`}>
                    <span className="ship-who"><b>{m.title}</b><br /><span className="s">{f.dateTime(new Date(`${m.ship_on}T12:00:00Z`), { dateStyle: "long", timeZone: "UTC" })}</span></span>
                    {m.copies !== null && <span>{carried.has(m.id) ? t("mailing.ways", { posted: m.copies - carried.get(m.id)!, carried: carried.get(m.id)! }) : t("mailing.copies", { n: m.copies })}</span>}
                    <span className={`tag ${m.status === "ready" ? "active" : "pending"}`}>{t(`mailing.status.${m.status}`)}</span>
                  </Link>
                ))}
              </div>
            ) : <p className="note" style={{ margin: 0 }}>{t("mailing.none")}</p>}
          </section>
          {pages > 1 && (
            <nav className="row between" aria-label={t("subs.pager")}>
              {page > 1 ? <Link className="ghost" href={`?p=${page - 1}`} rel="prev">{t("subs.prev")}</Link> : <span />}
              <span className="s">{t("subs.page", { from: (page - 1) * PER + 1, to: Math.min(page * PER, total), total })}</span>
              {page < pages ? <Link className="ghost" href={`?p=${page + 1}`} rel="next">{t("subs.next")}</Link> : <span />}
            </nav>
          )}
        </div>
      </div>
    </>
  );
}
