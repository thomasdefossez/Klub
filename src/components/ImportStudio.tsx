"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { CopyLink } from "@/components/CopyLink";
import { checkImport, sendRows, startImport, type Check, type Sent } from "@/lib/actions/import";
import { decode, FIELDS, guessMapping, guessOffer, guessOrder, guessState, PAPER_FIELDS, parseTable, readRows, STATES, valuesOf, type Field, type FileError, type Mapping, type Order, type State, type Table } from "@/lib/import-rules";
import { monthlyCost, type Pricing } from "@/lib/pricing";

type Offer = { id: string; kind: string; label: string };
type Props = { offers: Offer[]; paper: boolean; today: string; /** abonnés actifs aujourd'hui */ active: number; pricing: Pricing; /** adresse de l'espace abonné */ account: string; brand: string; /** une reprise a déjà eu lieu */ again: boolean; /** Stancer : la carte ne s'enregistre pas à l'avance */ later: boolean };
type Step = { at: "choose" } | { at: "checking" } | { at: "checked"; check: Check } | { at: "sending"; sent: number } | { at: "stopped"; from: number; total: Sent } | { at: "done"; total: Sent };

const PACK = 250;
const SAMPLE = "data:text/csv;charset=utf-8,%EF%BB%BF" + encodeURIComponent("E-mail;Prénom;Nom;Formule;Statut;Début;Échéance\r\nlea.dupont@example.com;Léa;Dupont;Mensuel;Actif;01/03/2024;15/02/2027\r\n");
const NONE: Sent = { created: 0, updated: 0, kept: 0, refused: 0 };

export function ImportStudio({ offers, paper, today, active, pricing, account, brand, again, later }: Props) {
  const t = useTranslations("import");
  const f = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const [file, setFile] = useState<{ name: string; table: Table } | null>(null);
  const [error, setError] = useState<FileError | "read" | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [states, setStates] = useState<Record<string, State | null>>({});
  const [plans, setPlans] = useState<Record<string, string | null>>({});
  const [order, setOrder] = useState<{ order: Order; sure: boolean }>({ order: "dmy", sure: true });
  const [step, setStep] = useState<Step>({ at: "choose" });
  const [failed, setFailed] = useState(false);
  const batch = useRef<string | null>(null);

  const guessStates = (tb: Table, col?: number) => Object.fromEntries((valuesOf(tb, col) ?? []).map((v) => [v.value, guessState(v.value)]));
  const guessPlans = (tb: Table, col?: number) => Object.fromEntries((valuesOf(tb, col) ?? []).map((v) => [v.value, guessOffer(v.value, offers)]));
  const back = () => { setStep({ at: "choose" }); setFailed(false); batch.current = null; };

  async function open(chosen: File | undefined) {
    if (!chosen) return;
    back();
    setFile(null);
    setError(null);
    try {
      const text = decode(new Uint8Array(await chosen.arrayBuffer()));
      const known: FileError | null = text === "tooBig" || text === "excel" ? text : null;
      const table = known ?? parseTable(text, (n) => t("column", { n }));
      if (typeof table === "string") return setError(table);
      const m = guessMapping(table.headers, paper);
      setMapping(m);
      setStates(guessStates(table, m.status));
      setPlans(guessPlans(table, m.plan));
      setOrder(guessOrder(table, [m.end, m.start]));
      setFile({ name: chosen.name, table });
    } catch {
      setError("read");
    }
  }
  function assign(field: Field, raw: string) {
    if (!file) return;
    const m = { ...mapping };
    if (raw === "") delete m[field];
    else m[field] = Number(raw);
    setMapping(m);
    if (field === "status") setStates(guessStates(file.table, m.status));
    if (field === "plan") setPlans(guessPlans(file.table, m.plan));
    if (field === "end" || field === "start") setOrder(guessOrder(file.table, [m.end, m.start]));
    back();
  }

  const table = file?.table;
  const statusValues = useMemo(() => (table ? valuesOf(table, mapping.status) : []), [table, mapping.status]);
  const planValues = useMemo(() => (table ? valuesOf(table, mapping.plan) : []), [table, mapping.plan]);
  const reading = useMemo(() => (table && mapping.email !== undefined ? readRows(table, { mapping, states, offers: plans, order: order.order, today }) : null), [table, mapping, states, plans, order, today]);
  const unsaid = statusValues?.filter((v) => !states[v.value]).length ?? 0;
  const ready = !!reading && statusValues !== null && planValues !== null && !unsaid;
  const busy = step.at === "checking" || step.at === "sending";
  const rows = reading ? [...reading.open, ...(again ? reading.ended : [])] : [];
  const day = (d: string | null) => (d ? f.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: "long", timeZone: "UTC" }) : t("none"));
  const euro = (n: number) => f.number(n, { style: "currency", currency: "EUR" });

  async function control() {
    setStep({ at: "checking" });
    setFailed(false);
    const sum: Check = { fresh: 0, known: 0, kept: 0 };
    const emails = reading!.open.map((r) => r.email);
    for (let i = 0; i < emails.length; i += 5000) {
      const c = await checkImport(emails.slice(i, i + 5000)).catch(() => null);
      if (!c) { setFailed(true); return setStep({ at: "choose" }); }
      sum.fresh += c.fresh; sum.known += c.known; sum.kept += c.kept;
    }
    setStep({ at: "checked", check: sum });
  }
  // Après une coupure, on repart du paquet qui n'a pas répondu : s'il était passé, le renvoyer ne crée personne de plus
  async function run(from = 0, before = NONE) {
    setStep({ at: "sending", sent: from });
    batch.current ??= await startImport().catch(() => null);
    const total = { ...before };
    for (let i = from; i < rows.length; i += PACK) {
      const r = batch.current && (await sendRows(batch.current, rows.slice(i, i + PACK)).catch(() => null));
      if (!r) { setStep({ at: "stopped", from: i, total }); return router.refresh(); }
      for (const k of ["created", "updated", "kept", "refused"] as const) total[k] += r[k];
      setStep({ at: "sending", sent: Math.min(rows.length, i + PACK) });
    }
    setStep({ at: "done", total });
    router.refresh();
  }

  if (step.at === "done") {
    const letter = t(later ? "letter.bodyLater" : "letter.body", { brand, url: account });
    return (
      <>
        <section className="box" role="status">
          <h2>{t("done.title", { n: step.total.created })}</h2>
          {step.total.updated > 0 && <p>{t("done.updated", { n: step.total.updated })}</p>}
          {step.total.kept > 0 && <p>{t("done.kept", { n: step.total.kept })}</p>}
          {step.total.refused > 0 && <p>{t("done.refused", { n: step.total.refused })}</p>}
          <p>{t("done.silent")}</p>
          <div className="row"><Link className="btn" href={`/${locale}/app/subscribers`}>{t("done.see")}</Link></div>
        </section>
        <section className="box">
          <h2>{t("letter.title")}</h2>
          <p className="hint">{t("letter.lead")}</p>
          <p style={{ whiteSpace: "pre-line", border: "2px dashed #CFC4F5", borderRadius: 18, padding: 16, overflowWrap: "anywhere" }}>{letter}</p>
          <div className="row"><CopyLink url={letter} label={t("letter.copy")} done={t("letter.copied")} /></div>
          <p className="msg">{t("stopOld")}</p>
        </section>
      </>
    );
  }

  return (
    <>
      <section className="box">
        <h2>{t("file.title")}</h2>
        <p className="hint">{t("file.lead")}</p>
        <label className="f">{t("file.label")}<input type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" disabled={busy} onChange={(e) => open(e.target.files?.[0])} /></label>
        <p className="note">{t("file.stays")} <a href={SAMPLE} download="klubo.csv">{t("file.sample")}</a></p>
        {error && <p className="msg err" role="alert">{t(`file.err.${error}`)}</p>}
      </section>

      {table && (
        <section className="box">
          <h2>{t("cols.title")}</h2>
          <p className="hint">{t("cols.lead", { n: table.rows.length })}</p>
          <div className="imp-cols">
            {FIELDS.filter((x) => paper || !PAPER_FIELDS.includes(x)).map((field) => {
              const col = mapping[field];
              const sample = col === undefined ? "" : table.rows.find((r) => r[col])?.[col];
              return (
                <label key={field} className="f">{t(`field.${field}`)}
                  <select value={col ?? ""} disabled={busy} onChange={(e) => assign(field, e.target.value)}>
                    <option value="">{t("cols.none")}</option>
                    {table.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                  </select>
                  {sample && <span className="s imp-sample">{t("cols.sample", { value: sample })}</span>}
                </label>
              );
            })}
          </div>
          {mapping.email === undefined && <p className="msg err" role="alert">{t("cols.noEmail")}</p>}
          {mapping.end === undefined && <p className="msg">{t("cols.noEnd")}</p>}
          {!order.sure && (
            <label className="f">{t("order.label")}
              <select value={order.order} disabled={busy} onChange={(e) => { setOrder({ order: e.target.value as Order, sure: false }); back(); }}>
                <option value="dmy">{t("order.dmy")}</option><option value="mdy">{t("order.mdy")}</option>
              </select>
            </label>
          )}
          {statusValues === null || planValues === null ? <p className="msg err" role="alert">{t("cols.tooMany", { field: t(statusValues === null ? "field.status" : "field.plan") })}</p> : (
            <>
              {statusValues.length > 0 && (
                <>
                  <h3>{t("states.title")}</h3>
                  <div className="imp-cols">
                    {statusValues.map((v) => (
                      <label key={v.value} className="f"><span>{v.value || t("empty")} <span className="s">({f.number(v.n)})</span></span>
                        <select value={states[v.value] ?? ""} disabled={busy} onChange={(e) => { setStates({ ...states, [v.value]: (e.target.value || null) as State | null }); back(); }}>
                          <option value="">{t("states.choose")}</option>{STATES.map((s) => <option key={s} value={s}>{t(`states.${s}`)}</option>)}
                        </select>
                      </label>
                    ))}
                  </div>
                </>
              )}
              {planValues.length > 0 && (
                <>
                  <h3>{t("plans.title")}</h3>
                  <div className="imp-cols">
                    {planValues.map((v) => (
                      <label key={v.value} className="f"><span>{v.value || t("empty")} <span className="s">({f.number(v.n)})</span></span>
                        <select value={plans[v.value] ?? ""} disabled={busy} onChange={(e) => { setPlans({ ...plans, [v.value]: e.target.value || null }); back(); }}>
                          <option value="">{t("plans.none")}</option>{offers.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                        </select>
                      </label>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </section>
      )}

      {table && reading && (
        <section className="box">
          <h2>{t("check.title")}</h2>
          <div className="facts">
            <div className="fact"><span className="s">{t("check.open")}</span><b>{f.number(reading.open.length)}</b></div>
            <div className="fact"><span className="s">{t("check.aside")}</span><b>{f.number(reading.problems.length)}</b></div>
            <div className="fact"><span className="s">{t("check.over")}</span><b>{f.number(reading.ended.length + reading.skipped)}</b></div>
          </div>
          {reading.open.length > 0 && (
            <>
              <h3>{t("check.firsts")}</h3>
              <div style={{ overflowX: "auto" }}>
                <table className="clients imp-table">
                  <thead><tr><th>{t("field.email")}</th><th>{t("check.name")}</th><th>{t("field.plan")}</th><th>{t("field.end")}</th></tr></thead>
                  <tbody>{reading.open.slice(0, 5).map((r) => (
                    <tr key={r.email}><td>{r.email}</td><td>{[r.first, r.last].filter(Boolean).join(" ") || t("none")}</td><td>{offers.find((o) => o.id === r.offer)?.label ?? t("none")}</td><td>{day(r.end)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </>
          )}
          <ul className="steps">
            {reading.leaving > 0 && <li>{t("check.leaving", { n: reading.leaving })}</li>}
            {reading.late > 0 && <li>{t("check.late", { n: reading.late })}</li>}
            {reading.noEnd > 0 && <li>{t("check.noEnd", { n: reading.noEnd })}</li>}
            {reading.noStart > 0 && <li>{t("check.noStart", { n: reading.noStart })}</li>}
            {reading.noOffer > 0 && <li>{t("check.noOffer", { n: reading.noOffer })}</li>}
            {reading.duplicates > 0 && <li>{t("check.duplicates", { n: reading.duplicates })}</li>}
            {reading.noAddress > 0 && <li>{t("check.noAddress", { n: reading.noAddress })}</li>}
          </ul>
          {reading.problems.length > 0 && (
            <details>
              <summary>{t("check.problems", { n: reading.problems.length })}</summary>
              <div className="list" style={{ marginTop: 10 }}>
                {reading.problems.slice(0, 50).map((p) => <div key={p.line} className="li"><b>{t("check.line", { n: p.line })}</b><span style={{ overflowWrap: "anywhere" }}>{t(`problem.${p.problem}`, { value: p.value })}</span></div>)}
              </div>
              {reading.problems.length > 50 && <p className="note">{t("check.more", { n: reading.problems.length - 50 })}</p>}
            </details>
          )}
          {unsaid > 0 && <p className="msg" role="status">{t("states.missing", { n: unsaid })}</p>}
          {failed && <p className="msg err" role="alert">{t("check.failed")}</p>}
          {(step.at === "choose" || step.at === "checking") && <div><button type="button" className="btn" disabled={!ready || !rows.length || busy} aria-busy={busy} onClick={control}>{t("check.go")}</button></div>}
          {(step.at === "checked" || step.at === "sending" || step.at === "stopped") && (
            <div className="stack" style={{ gap: 14 }} aria-live="polite">
              {step.at === "checked" && (
                <div className="msg" style={{ fontWeight: 400 }}>
                  <b>{t("sure.new", { n: step.check.fresh })}</b>
                  {step.check.known > 0 && <><br />{t("sure.known", { n: step.check.known })}</>}
                  {step.check.kept > 0 && <><br />{t("sure.kept", { n: step.check.kept })}</>}
                  <br />{t("sure.bill", { now: euro(monthlyCost(active, pricing)), then: euro(monthlyCost(active + Math.min(step.check.fresh, reading.open.filter((r) => r.status === "active").length), pricing)) })}
                  <br />{t("sure.silent")}
                </div>
              )}
              {step.at === "sending" && <><p>{t("sending", { n: step.sent, total: rows.length })}</p><div className="gauge" role="progressbar" aria-valuemin={0} aria-valuemax={rows.length} aria-valuenow={step.sent} aria-label={t("check.title")}><i style={{ width: `${(step.sent / Math.max(1, rows.length)) * 100}%` }} /></div></>}
              {step.at === "stopped" && <p className="msg err" role="alert">{t("stopped", { n: step.total.created })}</p>}
              {step.at !== "sending" && <div><button type="button" className="btn" disabled={step.at === "checked" && rows.length === step.check.kept} onClick={() => (step.at === "stopped" ? run(step.from, step.total) : run())}>{step.at === "stopped" ? t("resume") : t("sure.go", { n: rows.length - step.check.kept })}</button></div>}
            </div>
          )}
        </section>
      )}
    </>
  );
}
