import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale, type Locale } from "@/i18n/routing";
import { canEditSubscribers, requireTenant, type Role } from "@/lib/dal";
import { getMediaPasses, getPassEmails, getPassShares, type MediaPass } from "@/lib/pass";
import { PASS_VAT_BPS, passExamples } from "@/lib/pass-rules";
import { createClient } from "@/lib/supabase/server";
import { PassAnswer, PassLeave } from "@/components/PassForms";

const TONE = { invited: "pending", accepted: "active", changed: "pending", declined: "cancelled", left: "" } as const;

// Pass commun proposé par Klubo à plusieurs médias : ses règles, l'accord du propriétaire, puis les parts de CE média seulement.
export default async function PassPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  const passes = await getMediaPasses(tenant.id);
  if (!passes.length) notFound();
  const supabase = await createClient();
  const { data } = await supabase.from("tenants").select("vat_bps").eq("id", tenant.id).maybeSingle();
  const t = await getTranslations({ locale, namespace: "pass" });
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("title")}</h1>
        <p className="lead">{t("lead")}</p>
      </div>
      <p className="msg">{t("preparing")}</p>
      {passes.map((p) => <PassSheet key={p.id} p={p} tenantId={tenant.id} role={role} vat={data?.vat_bps ?? null} locale={locale} />)}
    </>
  );
}

async function PassSheet({ p, tenantId, role, vat, locale }: { p: MediaPass; tenantId: string; role: Role; vat: number | null; locale: Locale }) {
  const inside = p.state === "accepted";
  const [t, f, shares, emails] = await Promise.all([
    getTranslations({ locale, namespace: "pass" }),
    getFormatter({ locale }),
    getPassShares(tenantId, p.id),
    inside && canEditSubscribers(role) ? getPassEmails(tenantId, p.id) : null,
  ]);
  const eur = (cents: number) => f.number(cents / 100, { style: "currency", currency: "EUR" });
  const pct = (v: number) => f.number(v / 100, { style: "percent", maximumFractionDigits: 1 });
  const date = (d: string) => f.dateTime(new Date(d), { dateStyle: "long", timeZone: "Europe/Paris" });
  const members = Math.max(2, p.others.length + 1);
  const ex = passExamples(p, members);
  const vatRate = pct(PASS_VAT_BPS / 100);
  const split = p.equal_percent === 0 ? t("ruleRead") : p.equal_percent === 100 ? t("ruleEqual") : t("ruleSplit", { pct: pct(p.equal_percent) });
  const owner = role === "owner";
  const answer = p.state === "invited" || p.state === "changed" || p.state === "declined";
  return (
    <div className="cols">
      <div className="main">
        <section className="box">
          <div className="row between"><h2 style={{ overflowWrap: "anywhere" }}>{p.name}</h2><span className={`tag ${TONE[p.state]}`}>{t(`state.${p.state}`)}</span></div>
          <ul className="steps">
            <li>{t("rulePrice", { price: eur(p.price_cents) })}</li>
            <li>{split} {p.equal_percent < 100 && t("ruleNothing")}</li>
            <li>{t("ruleKlubo", { pct: pct(p.commission_bps / 100) })}</li>
            <li>{t("ruleSeller", { vat: vatRate })}</li>
          </ul>
          <h3>{t("example")}</h3>
          <div className="facts">
            {(["onlyMe", "everyone", "onlyOthers"] as const).map((k) => <div className="fact" key={k}><b>{eur(ex[k])}</b><span className="s">{t(`ex.${k}`)}</span></div>)}
          </div>
          <p className="hint">{t("exampleHelp", { n: members })}</p>
        </section>
        {shares.length > 0 && (
          <section className="box">
            <h2>{t("shares")}</h2>
            <div style={{ overflowX: "auto", position: "relative" }}>
              <table className="clients">
                <thead><tr><th scope="col">{t("col.month")}</th><th scope="col" className="n">{t("col.due")}</th><th scope="col" className="n">{t("col.readers")}</th><th scope="col" className="n">{t("col.days")}</th><th scope="col" className="n">{t("col.gross")}</th><th scope="col" className="n">{t("col.vat")}</th><th scope="col" className="n">{t("col.klubo")}</th></tr></thead>
                <tbody>
                  {shares.map((s) => (
                    <tr key={s.month}>
                      <th scope="row">{f.dateTime(new Date(`${s.month}T12:00:00Z`), { month: "long", year: "numeric" })}{!s.closed && <><br /><span className="s">{t("running")}</span></>}</th>
                      <td className="n"><b>{eur(s.due_cents)}</b></td><td className="n">{t("of", { n: s.readers, total: s.pass_readers })}</td><td className="n">{f.number(s.days)}</td><td className="n">{eur(s.gross_cents)}</td><td className="n">{eur(s.vat_cents)}</td><td className="n">{eur(s.commission_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="hint">{t("sharesHelp")}</p>
          </section>
        )}
        <section className="box">
          <h2>{t("sees")}</h2>
          <ul className="steps" style={{ gap: 8 }}><li>{t("see1")}</li><li>{t("see2")}</li><li>{t("see3")}</li></ul>
        </section>
      </div>
      <div className="side">
        <section className="box" style={answer ? { background: "var(--cream)" } : undefined}>
          <h2>{t(answer ? "yourAnswer" : "yourPlace")}</h2>
          <p>{p.others.length ? t("others", { names: f.list(p.others) }) : t("alone")}</p>
          {answer && vat !== PASS_VAT_BPS && <p className="note">{t("err.vat")}</p>}
          {answer ? (
            owner ? <PassAnswer id={p.id} version={p.version} site={p.site_url ?? ""} canDecline={p.state === "invited"} /> : <p className="note">{t("ownerOnly")}</p>
          ) : p.state === "left" ? <p>{t("leftHelp")}</p> : (
            <>
              {p.accepted_at && <p className="hint">{t("since", { date: date(p.accepted_at) })}</p>}
              {p.ends_on ? <p><b>{t("ending", { date: date(p.ends_on) })}</b></p> : <PassLeave id={p.id} />}
            </>
          )}
          {p.state === "changed" && owner && <PassLeave id={p.id} />}
        </section>
        {emails && (
          <section className="box">
            <h2>{t("emails")}</h2>
            {emails.length ? <div className="list">{emails.map((r) => <div className="li" key={r.email}><span style={{ overflowWrap: "anywhere" }}>{r.email}<br /><span className="s">{date(r.shared_at)}</span></span></div>)}</div> : <p className="note">{t("emailsNone")}</p>}
          </section>
        )}
      </div>
    </div>
  );
}
