import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, requireTenant } from "@/lib/dal";
import { buildReport, change, cleanSpec, insights, type Insight } from "@/lib/report-rules";
import { chartOf, headline, movesChart, reportText } from "@/lib/report-view";
import { reportSource, type Card } from "@/lib/reports";
import { createClient } from "@/lib/supabase/server";
import { ReportAsk, ReportTools } from "@/components/ReportForms";
import { ReportChart } from "@/components/ReportChart";
import { RollingNumber } from "@/components/RollingNumber";

export const maxDuration = 90; // une carte = jusqu'à trois réponses de l'IA

/** Reporting : ce que les chiffres veulent dire, 4 indicateurs, 2 graphiques, puis les cartes créées en posant une question. */
export default async function Reports({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  const [t, f, supabase] = await Promise.all([getTranslations({ locale }), getFormatter({ locale }), createClient()]);
  const [{ data, offers }, cardsQ] = await Promise.all([
    reportSource(tenant.id),
    supabase.from("report_cards").select("id, question, title, spec, analysis, next_step, analyzed_at").eq("tenant_id", tenant.id).order("created_at", { ascending: false }),
  ]);
  if (cardsQ.error) throw new Error(`reports: ${cardsQ.error.code}`);
  const cards = (cardsQ.data ?? []) as Card[];
  const x = reportText(f, t, offers);
  const k = data.days;
  const canAsk = canEditSubscribers(role);
  const said = insights(data, offers);

  // Comparés à il y a 30 jours : un mois à peine commencé ne fausse rien
  const arpa = k.subs ? k.mrr / k.subs : null, arpaBefore = k.subs30 ? k.mrr30 / k.subs30 : null;
  const churn = k.subs30 ? (k.lost / k.subs30) * 100 : null, churnBefore = k.subs60 ? (k.lost30 / k.subs60) * 100 : null;
  const tiles = [
    { key: "mrr", text: x.value("mrr", k.mrr), pct: change(k.mrr30, k.mrr), upIsGood: true },
    { key: "subscribers", text: x.value("subscribers", k.subs), pct: change(k.subs30, k.subs), upIsGood: true },
    { key: "arpa", text: x.value("arpa", arpa), pct: change(arpaBefore, arpa), upIsGood: true },
    { key: "churn", text: x.value("churn", churn), pct: null, before: churnBefore, now: churn, upIsGood: false },
  ];

  const curve = buildReport(data, offers, { metric: "mrr", split: "none", months: 12, chart: "line" });
  const moves = {
    months: curve.months,
    up: curve.months.map((m) => data.moves.reduce((a, v) => a + (v.m === m ? v.up : 0), 0)),
    down: curve.months.map((m) => data.moves.reduce((a, v) => a + (v.m === m ? v.down : 0), 0)),
  };
  const offerName = (id: string) => { const o = offers.find((v) => v.id === id); return o ? o.name ?? t(`offer.${o.kind}`) : ""; };
  const say = (i: Insight): { title: string; text: string } => {
    switch (i.kind) {
      case "growth": return { title: t(`report.say.growth.${i.way}`, { amount: x.euro(i.cents), pct: i.pct === null ? "" : ` (${x.signed(i.pct)})` }), text: t("report.say.growth.text", { fresh: i.fresh, lost: i.lost }) };
      case "leaving": return { title: t("report.say.leaving.title", { n: i.n }), text: t("report.say.leaving.text", { amount: x.euro(i.cents) }) };
      case "churn": return { title: t("report.say.churn.title", { rate: x.pct(i.rate) }), text: `${t(`report.say.churn.${i.way}`)} ${t("report.say.churn.stay", { n: i.stay })}` };
      case "reason": return { title: t("report.say.reason.title", { reason: t(`retention.reason.${i.reason}`) }), text: t("report.say.reason.text", { n: i.n, of: i.of }) };
      case "weight": return { title: t("report.say.weight.title", { offer: offerName(i.offer), pct: x.pct(i.pct) }), text: t("report.say.weight.text") };
    }
  };

  return (
    <>
      <div><h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.reports")}</h1><p className="lead">{t("report.lead")}</p></div>

      <section className="box rep-said">
        <h2>{t("report.saidTitle")}</h2>
        {said.length ? (
          <ul>{said.map((i) => { const s = say(i); return <li key={i.kind}><b>{s.title}</b><span>{s.text}</span></li>; })}</ul>
        ) : <p>{t("report.saidNone")}</p>}
      </section>

      <div className="kpis">
        {tiles.map((v, i) => {
          const gap = v.key === "churn" ? (v.now != null && v.before != null ? v.now - v.before : null) : v.pct;
          const flat = gap === null || Math.abs(gap) < 0.05;
          return (
            <div className="kpi" key={v.key}>
              <span className="s">{t(`report.metric.${v.key}`)}</span>
              <b><RollingNumber text={v.text} delay={i * 80} /></b>
              <span className={`trend ${flat ? "" : gap! > 0 === v.upIsGood ? "up" : "down"}`}>
                {gap === null ? t("report.noBefore") : <><span aria-hidden="true">{flat ? "=" : gap > 0 ? "▲" : "▼"}</span>{" "}{flat ? t("report.same") : v.key === "churn" ? t("report.was", { d: x.pct(v.before!) }) : t("report.vs", { d: x.signed(gap) })}</>}
              </span>
              <span className="s">{t(`report.help.${v.key}`)}</span>
            </div>
          );
        })}
      </div>

      <div className="rep-grid">
        <section className="box"><h2>{t("report.curveTitle")}</h2><ReportChart {...chartOf(curve, x, f, t, t("report.curveTitle"))} /></section>
        <section className="box"><h2>{t("report.movesTitle")}</h2><ReportChart {...movesChart(moves, x, f, t)} /></section>
      </div>
      <p className="note">{t("report.method", { month: x.month(data.month, "long") })}</p>

      <section className="stack" id="cards" style={{ marginTop: 14 }}>
        <div><h2>{t("report.cardsTitle")}</h2><span className="s">{t("report.cardsLead")}</span></div>
        {canAsk && <ReportAsk />}
        {cards.length > 0 && (
          <div className="rep-grid">
            {cards.map((c) => {
              const r = buildReport(data, offers, cleanSpec(c.spec));
              const h = headline(r, x, t);
              const empty = r.series.every((s) => s.values.every((v) => !v));
              return (
                <article className="box rep-card" key={c.id}>
                  <div><h3>{c.title}</h3>{c.title !== c.question && <span className="s">{c.question}</span>}</div>
                  {empty ? <p className="note">{t("report.nothing")}</p> : <>
                    <div className="rep-head"><b>{h.value}</b><span className="s">{t(`report.metric.${r.spec.metric}`)}, {h.over}</span></div>
                    {h.trend && <span className={`trend ${h.trend.good === null ? "" : h.trend.good ? "up" : "down"}`}><span aria-hidden="true">{h.trend.sign > 0 ? "▲" : h.trend.sign < 0 ? "▼" : "="}</span> {h.trend.text}</span>}
                    <ReportChart {...chartOf(r, x, f, t, c.title)} />
                  </>}
                  {c.analysis && <div className="rep-say"><p>{c.analysis}</p>{c.next_step && <p><b>{t("report.next")}</b> {c.next_step}</p>}</div>}
                  <div className="row between rep-foot">
                    <span className="s">{c.analysis ? t("report.written", { date: f.dateTime(new Date(c.analyzed_at), { dateStyle: "medium", timeZone: "Europe/Paris" }) }) : t("report.noAnalysis")}</span>
                    {canAsk && <ReportTools id={c.id} title={c.title} />}
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {!cards.length && !canAsk && <p className="note">{t("report.noCards")}</p>}
      </section>
    </>
  );
}
