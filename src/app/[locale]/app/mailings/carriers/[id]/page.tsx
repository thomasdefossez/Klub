import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { CarrierForm, CloseStatement, PrintButton, RemoveCarrier, StopForm } from "@/components/DeliveryForms";
import { isLocale } from "@/i18n/routing";
import { requireTenant } from "@/lib/dal";
import { canDeliver, getCarriers } from "@/lib/delivery";
import { pickMonth, shiftMonth } from "@/lib/delivery-rules";
import { parisDay } from "@/lib/options-rules";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

type Stop = { subscriber_id: string; placed: boolean; stop: number; recipient: string; line1: string; line2: string | null; postcode: string; city: string };
type Round = { mailing_id: string; sector_id: string; rate_mills: number; copies: number; missed: number; amount_cents: number; mailings: { title: string; ship_on: string } };

/** Un porteur : son relevé du mois, l'ordre de sa tournée, ses réglages. */
export default async function CarrierPage({ params, searchParams }: { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ m?: string }> }) {
  const { locale, id } = await params;
  if (!isLocale(locale) || !uuidSchema.safeParse(id).success) notFound();
  const { tenant, role } = await requireTenant(locale);
  if (!(await canDeliver(tenant.id, role))) notFound();
  const today = parisDay();
  const month = pickMonth((await searchParams).m, today);
  const next = shiftMonth(month, 1);
  const supabase = await createClient();
  const [t, f, all, tour, rounds, statement] = await Promise.all([
    getTranslations({ locale, namespace: "delivery" }), getFormatter({ locale }), getCarriers(tenant.id),
    supabase.rpc("delivery_tour", { p_carrier: id }).limit(1000),
    supabase.from("mailing_rounds").select("mailing_id, sector_id, rate_mills, copies, missed, amount_cents, mailings!inner(title, ship_on)").eq("carrier_id", id).gte("mailings.ship_on", month).lt("mailings.ship_on", next).limit(1000),
    supabase.from("carrier_statements").select("month").eq("carrier_id", id).eq("month", month).maybeSingle(),
  ]);
  const c = all.find((x) => x.id === id);
  if (!c) notFound();
  const failed = tour.error ?? rounds.error ?? statement.error;
  if (failed) throw new Error(`carrier: ${failed.code}`);
  const stops = tour.data as Stop[];
  const lines = (rounds.data as unknown as Round[]).sort((a, b) => a.mailings.ship_on.localeCompare(b.mailings.ship_on) || a.mailings.title.localeCompare(b.mailings.title));
  const eur = (n: number, digits = 2) => f.number(n, { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: digits });
  const date = (d: string) => f.dateTime(new Date(`${d}T12:00:00Z`), { day: "numeric", month: "short", timeZone: "UTC" });
  const label = f.dateTime(new Date(`${month}T12:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" });
  const sum = (k: "copies" | "missed" | "amount_cents") => lines.reduce((n, l) => n + l[k], 0);
  const names = new Map(all.map((x) => [x.id, x.name]));
  const nav = (m: string) => `?m=${m.slice(0, 7)}`;
  return (
    <>
      <div className="noprint"><Link className="ghost" href={`/${locale}/app/mailings/carriers${nav(month)}`}>{t("all")}</Link></div>
      <div className="row between">
        <h1 style={{ fontSize: "clamp(24px,3vw,34px)", overflowWrap: "anywhere" }}>{c.name}</h1>
        {!c.active && <span className="tag">{t("gone")}</span>}
      </div>
      <div className={c.active ? "cols" : "stack"}>
        <div className="main">
          <section className="box">
            <div className="row between">
              <h2>{t("statement", { month: label })}</h2>
              <nav className="row noprint" aria-label={t("months")}>
                <Link className="ghost" href={nav(shiftMonth(month, -1))} rel="prev">{t("prev")}</Link>
                {month < today.slice(0, 7) + "-01" && <Link className="ghost" href={nav(next)} rel="next">{t("next")}</Link>}
              </nav>
            </div>
            {lines.length ? (
              <>
                <p className="only-print">{tenant.name}</p>
                <div className="legal-table pay-table">
                  <table>
                    <thead><tr>{(["issue", "given", "notDelivered", "ratePer", "amount"] as const).map((k) => <th key={k} scope="col">{t(`col.${k}`)}</th>)}</tr></thead>
                    <tbody>
                      {lines.map((l) => (
                        <tr key={l.mailing_id + l.sector_id}>
                          <th scope="row"><Link href={`/${locale}/app/mailings/${l.mailing_id}/rounds/${l.sector_id}`}><b>{l.mailings.title}</b></Link><br /><span className="s">{date(l.mailings.ship_on)}{l.sector_id !== c.id && <> · {t("instead", { name: names.get(l.sector_id) ?? "" })}</>}</span></th>
                          <td>{l.copies}</td><td>{l.missed}</td><td>{eur(l.rate_mills / 1000, 3)}</td><td>{eur(l.amount_cents / 100)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot><tr><th scope="row">{t("sum")}</th><td>{sum("copies")}</td><td>{sum("missed")}</td><td /><td><b>{eur(sum("amount_cents") / 100)}</b></td></tr></tfoot>
                  </table>
                </div>
                <p className="hint">{t("statementHelp")}</p>
                <div className="row">
                  {next <= today && <CloseStatement id={c.id} month={month} closed={!!statement.data} />}
                  {statement.data && <span className="tag active">{t("closed")}</span>}
                  <PrintButton>{t("printStatement")}</PrintButton>
                </div>
              </>
            ) : <p className="note" style={{ margin: 0 }}>{t("nothingMonth")}</p>}
          </section>
          {c.active && (
            <section className="box noprint">
              <div className="row between">
                <div style={{ flex: "1 1 320px" }}><h2>{t("tour", { n: stops.length })}</h2><p className="hint">{t(stops.length ? "tourHelp" : "tourEmpty")}</p></div>
                {stops.length > 0 && <Link className="btn" href={`/${locale}/app/mailings/carriers/map?c=${c.id}`}>{t("seeMap")}</Link>}
              </div>
              {stops.length > 0 && (
                <div className="list">
                  {stops.map((s) => (
                    <div className="li" key={s.subscriber_id}>
                      <span className="ship-who"><Link href={`/${locale}/app/subscribers/${s.subscriber_id}#address`}><b>{s.recipient}</b></Link>{!s.placed && stops.some((x) => x.placed) && <> <span className="tag pending">{t("toPlace")}</span></>}<br /><span className="s">{[s.line1, s.line2, `${s.postcode} ${s.city}`].filter(Boolean).join(", ")}</span></span>
                      <StopForm key={s.stop} subscriber={s.subscriber_id} stop={s.stop} max={stops.length} name={s.recipient} />
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
        {c.active && (
          <div className="side noprint">
            <section className="box">
              <h2>{t("settings")}</h2>
              <CarrierForm carrier={c} rate={c.rate_mills ? f.number(c.rate_mills / 1000, { minimumFractionDigits: 2, maximumFractionDigits: 3 }) : ""} />
              <RemoveCarrier id={c.id} />
            </section>
          </div>
        )}
      </div>
    </>
  );
}
