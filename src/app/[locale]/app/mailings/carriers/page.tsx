import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { CarrierForm } from "@/components/DeliveryForms";
import { isLocale } from "@/i18n/routing";
import { requireTenant } from "@/lib/dal";
import { canDeliver, getCarriers, getTotals } from "@/lib/delivery";
import { pickMonth, shiftMonth } from "@/lib/delivery-rules";
import { parisDay } from "@/lib/options-rules";

/** Les porteurs, et ce qui revient à chacun pour le mois choisi. */
export default async function Carriers({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ m?: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  if (!(await canDeliver(tenant.id, role))) notFound();
  const today = parisDay();
  const month = pickMonth((await searchParams).m, today);
  const [t, f, all, totals] = await Promise.all([getTranslations({ locale, namespace: "delivery" }), getFormatter({ locale }), getCarriers(tenant.id), getTotals(tenant.id, month)]);
  const carriers = all.filter((c) => c.active || totals.has(c.id)); // un porteur parti reste visible les mois où il a livré
  const label = f.dateTime(new Date(`${month}T12:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" });
  const eur = (cents: number) => f.number(cents / 100, { style: "currency", currency: "EUR" });
  const sum = [...totals.values()].reduce((n, x) => n + Number(x.amount_cents), 0);
  const m = month.slice(0, 7);
  return (
    <>
      <div><Link className="ghost" href={`/${locale}/app/mailings`}>{t("back")}</Link></div>
      <div className="row between">
        <div className="stack" style={{ gap: 6, flex: "1 1 320px" }}>
          <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("title")}</h1>
          <p className="hint">{t("lead")}</p>
        </div>
        {carriers.some((c) => c.active) && <Link className="btn" href={`/${locale}/app/mailings/carriers/map`}>{t("seeMap")}</Link>}
      </div>
      <div className={carriers.length ? "cols" : "stack"}>
        {carriers.length > 0 && (
          <div className="main">
            <section className="box">
              <div className="row between">
                <h2 className="cap">{label}</h2>
                <nav className="row" aria-label={t("months")}>
                  <Link className="ghost" href={`?m=${shiftMonth(month, -1).slice(0, 7)}`} rel="prev">{t("prev")}</Link>
                  {m < today.slice(0, 7) && <Link className="ghost" href={`?m=${shiftMonth(month, 1).slice(0, 7)}`} rel="next">{t("next")}</Link>}
                </nav>
              </div>
              <div className="list">
                {carriers.map((c) => {
                  const x = totals.get(c.id);
                  return (
                    <Link key={c.id} className="li" href={`/${locale}/app/mailings/carriers/${c.id}?m=${m}`}>
                      <span className="ship-who"><b>{c.name}</b><br /><span className="s">{c.active ? c.postcodes.slice(0, 6).join(", ") + (c.postcodes.length > 6 ? "…" : "") || t("noSector") : t("gone")}</span></span>
                      {x?.closed && <span className="tag active">{t("closed")}</span>}
                      {x ? <span>{t("delivered", { n: x.copies - x.missed })} · <b>{eur(x.amount_cents)}</b></span> : <span className="s">{t("nothing")}</span>}
                    </Link>
                  );
                })}
              </div>
              {totals.size > 0 && <div className="row between"><b>{t("total", { amount: eur(sum) })}</b><a className="ghost" href={`/api/carriers/export?m=${m}&l=${locale}`} download>{t("file")}</a></div>}
            </section>
          </div>
        )}
        <div className="side">
          <section className="box">
            <h2>{t("new")}</h2>
            <CarrierForm />
          </section>
        </div>
      </div>
    </>
  );
}
