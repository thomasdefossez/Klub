import type { ReactNode } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { billingLive, billingOpen } from "@/lib/klubo-billing";
import { getCatalog, getTenantOptions } from "@/lib/options";
import { invoiceLines, monthOf, nextMonth, optionState, parisDay, prorata, totalCents } from "@/lib/options-rules";
import { monthlyCost, type Pricing } from "@/lib/pricing";
import { AddMethod, OptionCard, type OptionView } from "@/components/OptionCard";

const INCLUDED = ["paywall", "reminders", "brand"] as const;

/** Mon compte, en deux colonnes sur toute la page : options, prochaine facture, moyen de paiement et factures, puis les autres cartes (`main` à gauche, `side` à droite). */
export async function AccountBilling({ tenantId, locale, active, pricing, suspended, owner, team, main, side }: { tenantId: string; locale: Locale; active: number; pricing: Pricing; suspended: boolean; owner: boolean; team: boolean; main: ReactNode; side: ReactNode }) {
  const [t, f, catalog, mine] = await Promise.all([getTranslations({ locale }), getFormatter({ locale }), getCatalog(), getTenantOptions(tenantId)]);
  const eur = (cents: number) => f.number(cents / 100, { style: "currency", currency: "EUR" });
  const today = parisDay();
  const next = nextMonth(monthOf(today));
  const asDate = (d: string) => new Date(`${d}T12:00:00Z`);
  const monthName = (d: string) => f.dateTime(asDate(d), { month: "long", timeZone: "UTC" });
  const dayName = (d: Date) => f.dateTime(d, { day: "numeric", month: "long", timeZone: "UTC" });
  const lastDay = new Date(asDate(next).getTime() - 864e5);

  const open = billingOpen();
  // Une carte enregistrée en test ne compte plus une fois Klubo passé en réel (et inversement)
  const method = open && mine.method?.livemode === billingLive() ? mine.method.method_label : null;

  const views = catalog.flatMap((o): OptionView[] => {
    const state = optionState(mine.options.find((x) => x.option_key === o.key), today);
    if (o.mode === "incl" || (o.mode === "off" && state === "no")) return [];
    const once = o.billing === "once";
    const soon = !o.available || o.price_cents === null;
    const shown = soon && state === "no" ? "soon" : state;
    const tag = { no: null, soon: t("opt.soon"), on: once ? t("opt.done") : t("opt.on"), gift: t("opt.gift"), stop: t("opt.ends", { date: dayName(lastDay) }) }[shown];
    const cents = o.price_cents;
    const price = cents === null || shown === "soon" ? null : shown === "gift" ? null : t(once ? "opt.priceOnce" : "opt.priceMonth", { amount: eur(cents) });
    const part = cents === null ? null : prorata(cents, today);
    const detail = cents === null || !part ? [] : once
      ? [{ label: t("opt.once"), amount: eur(cents) }]
      : [
          { label: t("opt.firstPart", { month: monthName(today), days: part.left }), amount: eur(part.cents) },
          { label: t("opt.thenMonthly", { month: monthName(next) }), amount: eur(o.next_price_cents ?? cents) },
        ];
    return [{
      key: o.key, once, state: shown, tag, price, detail, cents: soon ? null : cents,
      newPrice: o.next_price_cents !== null && (shown === "on" || shown === "no") ? t("opt.newPrice", { date: dayName(asDate(next)), amount: eur(o.next_price_cents) }) : null,
      terms: method ? t(once ? "opt.debitOnce" : "opt.debitMonth", { month: monthName(next), method }) : "",
    }];
  });

  const lines = suspended ? [] : invoiceLines({ month: next, active, subsCents: Math.round(monthlyCost(active, pricing) * 100), catalog, options: mine.options, charges: mine.charges, upcoming: true });
  const free = Math.min(active, pricing.free);
  const included = [...INCLUDED.map((k) => t(`opt.i.${k}`)), ...catalog.filter((o) => o.mode === "incl" && o.available).map((o) => t(`opt.n.${o.key}`))];

  return (
    <div className="acct" id="billing">
      <div className="acct-main">
        {views.length > 0 && (
          <section className="box" id="options">
            <div><h2>{t("opt.title")}</h2><p className="hint" style={{ fontSize: 16 }}>{t("opt.lead")}</p></div>
            {views.map((o) => <OptionCard key={o.key} o={o} manage={owner && open && !suspended} method={!!method} />)}
            {!owner && <p className="note" style={{ margin: 0 }}>{t("opt.ownerOnly")}</p>}
            {owner && !open && <p className="note" style={{ margin: 0 }}>{t("opt.err.closed")}</p>}
          </section>
        )}
        {team && (
          <section className="box">
            <h2>{t("acc.invoices")}</h2>
            {mine.invoices.length === 0 ? <p className="note" style={{ margin: 0 }}>{t("acc.noInvoices")}</p> : (
              <div className="list">
                {mine.invoices.map((i) => (
                  <div className="li" key={i.id}>
                    <b style={{ flex: "1 1 160px" }}>{f.dateTime(asDate(i.month), { month: "long", year: "numeric", timeZone: "UTC" })}</b>
                    <span>{eur(i.total_cents)}</span>
                    <span className={`tag ${i.status === "paid" ? "active" : i.status === "open" || i.status === "no_method" ? "failed" : ""}`}>{t(`opt.inv.${i.status}`)}</span>
                    {i.hosted_url?.startsWith("https://") && <a className="ghost" href={i.hosted_url} target="_blank" rel="noreferrer">{t("opt.inv.see")}</a>}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
        {main}
      </div>
      <div className="acct-side">
        <section className="box" style={{ background: "var(--cream)" }}>
          <h2>{t("opt.next", { month: monthName(next) })}</h2>
          <span className="price" style={{ fontSize: 36 }}>{eur(totalCents(lines))}</span>
          <div className="stack" style={{ gap: 8 }}>
            {!lines.some((l) => l.kind === "subs") && <div className="tier"><span>{t("opt.lineSubs", { n: active })}</span><b>{eur(0)}</b></div>}
            {lines.map((l, i) => (
              <div className="tier" key={i}>
                <span>{l.kind === "subs" ? `${t("opt.lineSubs", { n: l.quantity })}, ${t("opt.lineFree", { n: f.number(free) })}` : l.kind === "prorata" ? t("opt.lineProrata", { name: t(`opt.n.${l.key}`), month: monthName(l.month) }) : t(`opt.n.${l.key}`)}</span>
                <b>{eur(l.cents)}</b>
              </div>
            ))}
          </div>
          <span className="note">{t("opt.estimate")}</span>
        </section>
        {team && open && (
          <section className="box">
            <h2>{t("opt.method")}</h2>
            {method ? <div className="row between"><b>{method}</b>{owner && <AddMethod label={t("opt.changeMethod")} className="ghost" />}</div> : (
              <><p style={{ margin: 0 }}>{t("opt.noMethod")}</p>{owner && <AddMethod label={t("opt.addMethod")} className="ghost" />}</>
            )}
            {!billingLive() && <span className="note">{t("opt.test")}</span>}
          </section>
        )}
        <section className="box">
          <h2>{t("opt.included")}</h2>
          <div className="stack" style={{ gap: 8 }}>
            {included.map((name) => <div className="tier" key={name} style={{ alignItems: "flex-start" }}><span>{name}</span><span className="tag active">{t("opt.inclTag")}</span></div>)}
          </div>
        </section>
        {side}
      </div>
    </div>
  );
}
