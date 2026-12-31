import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { MissedButton, PrintButton, ReplaceForm } from "@/components/DeliveryForms";
import { isLocale } from "@/i18n/routing";
import { requireTenant } from "@/lib/dal";
import { canDeliver, getCarriers } from "@/lib/delivery";
import { monthOf } from "@/lib/options-rules";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

type Round = { carrier_id: string; copies: number; missed: number; mailings: { title: string; ship_on: string } };
type Line = { id: string; stop: number; subscriber_id: string; recipient: string; line1: string; line2: string | null; postcode: string; city: string; missed_at: string | null };

/** Une tournée pour un envoi : la feuille de route à imprimer, puis les exemplaires non livrés. */
export default async function RoundPage({ params }: { params: Promise<{ locale: string; id: string; sector: string }> }) {
  const { locale, id, sector } = await params;
  if (!isLocale(locale) || !uuidSchema.safeParse(id).success || !uuidSchema.safeParse(sector).success) notFound();
  const { tenant, role } = await requireTenant(locale);
  if (!(await canDeliver(tenant.id, role))) notFound();
  const supabase = await createClient();
  const [t, f, all, round, lines] = await Promise.all([
    getTranslations({ locale, namespace: "delivery" }), getFormatter({ locale }), getCarriers(tenant.id),
    supabase.from("mailing_rounds").select("carrier_id, copies, missed, mailings!inner(title, ship_on)").eq("mailing_id", id).eq("sector_id", sector).eq("tenant_id", tenant.id).maybeSingle(),
    supabase.from("mailing_lines").select("id, stop, subscriber_id, recipient, line1, line2, postcode, city, missed_at").eq("mailing_id", id).eq("sector_id", sector).order("stop").limit(1000),
  ]);
  // Une feuille de route incomplète laisserait des abonnés sans journal
  const failed = round.error ?? lines.error;
  if (failed || lines.data!.length === 1000) throw new Error(`round: ${failed?.code ?? "too long"}`);
  if (!round.data) notFound();
  const r = round.data as unknown as Round;
  const { data: statement } = await supabase.from("carrier_statements").select("month").eq("carrier_id", r.carrier_id).eq("month", monthOf(r.mailings.ship_on)).maybeSingle();
  const name = (x: string) => all.find((c) => c.id === x)?.name ?? "";
  const stops = lines.data as Line[];
  return (
    <>
      <div className="noprint"><Link className="ghost" href={`/${locale}/app/mailings/${id}`}>{t("backMailing")}</Link></div>
      <div>
        <h1 style={{ fontSize: "clamp(24px,3vw,34px)", overflowWrap: "anywhere" }}>{t("round", { name: name(r.carrier_id) })}</h1>
        <span className="s">{r.mailings.title} · {f.dateTime(new Date(`${r.mailings.ship_on}T12:00:00Z`), { dateStyle: "full", timeZone: "UTC" })} · {t("copies", { n: r.copies })}{r.carrier_id !== sector && <> · {t("instead", { name: name(sector) })}</>}</span>
      </div>
      <div className="cols">
        <div className="side noprint">
          <section className="box">
            {stops.length > 0 && <PrintButton>{t("print")}</PrintButton>}
            <p className="hint">{t("sheetHelp")}</p>
            {statement ? <p className="msg" style={{ margin: 0 }}>{t("closedHelp")}</p> : (
              <details>
                <summary>{t("replace")}</summary>
                <div className="stack" style={{ marginTop: 10 }}><p className="hint">{t("replaceHelp")}</p><ReplaceForm key={r.carrier_id} mailing={id} sector={sector} carrier={r.carrier_id} carriers={all.filter((c) => c.active || c.id === sector || c.id === r.carrier_id)} /></div>
              </details>
            )}
          </section>
        </div>
        <div className="main">
          <section className="box sheet">
            <div className="noprint"><h2>{t("stops")}</h2><p className="hint">{t("missedCount", { n: r.missed })}</p></div>
            {stops.length ? (
              <ol className="list stops">
                {stops.map((l) => (
                  <li className="li" key={l.id}>
                    <b className="stop-n">{l.stop}</b>
                    <span className="ship-who"><b>{l.recipient}</b><br />{l.line1}{l.line2 && <>, {l.line2}</>}<br /><span className="s">{l.postcode} {l.city}</span></span>
                    {l.missed_at && <span className="tag failed noprint">{t("isMissed")}</span>}
                    {!statement && <MissedButton id={l.id} missed={!!l.missed_at} name={l.recipient} />}
                    <span className="tick only-print" aria-hidden="true" />
                  </li>
                ))}
              </ol>
            ) : <p className="note" style={{ margin: 0 }}>{t("erased")}</p>}
          </section>
        </div>
      </div>
    </>
  );
}
