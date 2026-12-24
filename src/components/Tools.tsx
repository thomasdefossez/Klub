"use client";
import { useId, useState, type ReactNode } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Copy } from "@/components/DomainCard";
import { BOT_KINDS, PERIODS, STRIPE_RATES, churn, parseAmount, planChange, revenuePerThousand, robotsRules, stripeFees, type BotKind, type PayMethod, type Period } from "@/lib/tools";

function useFormats() {
  const f = useFormatter();
  return {
    eur: (v: number) => f.number(v, { style: "currency", currency: "EUR" }),
    pct: (v: number) => f.number(v, { style: "percent", maximumFractionDigits: 1 }),
    num: (v: number) => f.number(v, { maximumFractionDigits: 1 }),
  };
}

function Tool({ id, children }: { id: "churn" | "fees" | "change" | "revenue" | "robots"; children: ReactNode }) {
  const t = useTranslations("tools");
  return (
    <section className="tool" id={id} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t(`${id}.title`)}</h2>
      <p className="hint">{t(`${id}.hint`)}</p>
      {children}
    </section>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="f">
      {label}
      <input type="text" inputMode="decimal" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** Le premier résultat est mis en avant. Sans résultat, on dit quoi corriger. */
function Results({ rows, fix }: { rows: Array<[label: string, value: string]> | null; fix: string }) {
  return (
    <div className="tool-out" aria-live="polite">
      {rows ? <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : <p>{fix}</p>}
    </div>
  );
}

export function ChurnTool() {
  const t = useTranslations("tools.churn");
  const { pct, num } = useFormats();
  const [period, setPeriod] = useState<Period>("month");
  const [start, setStart] = useState("1000");
  const [lost, setLost] = useState("50");
  const r = churn(parseAmount(start), parseAmount(lost), period);
  return (
    <Tool id="churn">
      <div className="tool-in">
        <label className="f">
          {t("period")}
          <select value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
            {(Object.keys(PERIODS) as Period[]).map((p) => <option key={p} value={p}>{t(p)}</option>)}
          </select>
        </label>
        <Field label={t("start")} value={start} onChange={setStart} />
        <Field label={t("lost")} value={lost} onChange={setLost} />
      </div>
      <Results fix={t("fix")} rows={r && [
        [t("rate"), pct(r.rate)],
        [t("retention"), pct(r.retention)],
        [t("yearly"), pct(r.yearly)],
        [t("life"), r.months === null ? t("noLoss") : t("months", { n: num(r.months) })],
      ]} />
    </Tool>
  );
}

export function FeesTool() {
  const t = useTranslations("tools.fees");
  const { eur, pct } = useFormats();
  const [price, setPrice] = useState("10");
  const [method, setMethod] = useState<PayMethod>("eea");
  const [billing, setBilling] = useState(true);
  const r = stripeFees(parseAmount(price), method, billing);
  return (
    <Tool id="fees">
      <div className="tool-in">
        <Field label={t("price")} value={price} onChange={setPrice} />
        <label className="f">
          {t("method")}
          <select value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
            {(Object.keys(STRIPE_RATES) as PayMethod[]).map((m) => <option key={m} value={m}>{t(m)}</option>)}
          </select>
        </label>
      </div>
      <label className="chk"><input type="checkbox" checked={billing} onChange={(e) => setBilling(e.target.checked)} />{t("billing")}</label>
      <Results fix={t("fix")} rows={r && [[t("net"), eur(r.net)], [t("fee"), eur(r.fee)], [t("share"), pct(r.share)]]} />
      <span className="note">{t.rich("note", { a: (c) => <a href="https://stripe.com/fr/pricing" target="_blank" rel="noreferrer">{c}</a> })}</span>
    </Tool>
  );
}

export function PlanChangeTool() {
  const t = useTranslations("tools.change");
  const { eur } = useFormats();
  const [from, setFrom] = useState("10");
  const [to, setTo] = useState("20");
  const [days, setDays] = useState("30");
  const [left, setLeft] = useState("12");
  const r = planChange(parseAmount(from), parseAmount(to), parseAmount(days), parseAmount(left));
  return (
    <Tool id="change">
      <div className="tool-in">
        <Field label={t("from")} value={from} onChange={setFrom} />
        <Field label={t("to")} value={to} onChange={setTo} />
        <Field label={t("days")} value={days} onChange={setDays} />
        <Field label={t("left")} value={left} onChange={setLeft} />
      </div>
      <Results fix={t("fix")} rows={r && [
        [r.due < 0 ? t("owed") : t("due"), eur(Math.abs(r.due))],
        [t("credit"), eur(r.credit)],
        [t("charge"), eur(r.charge)],
        [t("next"), eur(r.next)],
      ]} />
    </Tool>
  );
}

export function RevenueTool() {
  const t = useTranslations("tools.revenue");
  const { eur } = useFormats();
  const [reads, setReads] = useState("400000");
  const [subs, setSubs] = useState("4000");
  const [ads, setAds] = useState("1000");
  const r = revenuePerThousand(parseAmount(reads), parseAmount(subs), parseAmount(ads));
  return (
    <Tool id="revenue">
      <div className="tool-in">
        <Field label={t("reads")} value={reads} onChange={setReads} />
        <Field label={t("subs")} value={subs} onChange={setSubs} />
        <Field label={t("ads")} value={ads} onChange={setAds} />
      </div>
      <Results fix={t("fix")} rows={r && [
        [t("total"), eur(r.total)],
        [t("fromSubs"), eur(r.subs)],
        [t("fromAds"), eur(r.ads)],
        [t("lift"), eur(r.lift)],
      ]} />
    </Tool>
  );
}

export function RobotsTool() {
  const t = useTranslations("tools.robots");
  const id = useId();
  const [blocked, setBlocked] = useState<BotKind[]>(["training"]);
  const rules = robotsRules(blocked);
  return (
    <Tool id="robots">
      <div className="tool-robots">
        <fieldset aria-describedby={id}>
          <legend>{t("block")}</legend>
          {BOT_KINDS.map((k) => (
            <label className="chk" key={k}>
              <input type="checkbox" checked={blocked.includes(k)} onChange={(e) => setBlocked(e.target.checked ? [...blocked, k] : blocked.filter((b) => b !== k))} />
              <span><b>{t(k)}</b><br />{t(`${k}Hint`)}</span>
            </label>
          ))}
          <span className="note" id={id}>{t("note")}</span>
        </fieldset>
        {rules ? (
          <div className="stack">
            <div className="row between"><b>robots.txt</b><Copy text={rules} /></div>
            <div className="snippet"><pre tabIndex={0}>{rules}</pre></div>
          </div>
        ) : <p className="msg">{t("none")}</p>}
      </div>
    </Tool>
  );
}
