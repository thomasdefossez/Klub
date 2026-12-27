"use client";
import { useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Submit } from "@/components/Submit";
import { acceptProposal, pausePrint, reportMissing, resumePrint, saveReaderAddress, type PrintState } from "@/lib/actions/reader-print";
import type { ReaderAddress } from "@/lib/reader-print";
import { addressCountries } from "@/lib/validation";

function Ids({ slug }: { slug: string }) {
  return <><input type="hidden" name="locale" value={useLocale()} /><input type="hidden" name="slug" value={slug} /></>;
}
function Err({ state }: { state: PrintState }) {
  const t = useTranslations("reader");
  if (!state?.error) return null;
  return <p className="msg err" role="alert">{t(state.error === "failed" ? "notice.error" : `print.err.${state.error}`)}</p>;
}

export function ReaderAddressForm({ slug, address, name }: { slug: string; address: ReaderAddress | null; name: string }) {
  const t = useTranslations();
  const [state, action] = useActionState(saveReaderAddress, undefined);
  const names = new Intl.DisplayNames([useLocale()], { type: "region" });
  // Champs contrôlés : une erreur ne fait pas perdre la saisie
  const [v, setV] = useState({ recipient: address?.recipient ?? name, line1: address?.line1 ?? "", line2: address?.line2 ?? "", postcode: address?.postcode ?? "", city: address?.city ?? "", country: address?.country ?? "FR" });
  const on = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <details open={!address}>
      <summary>{t(address ? "reader.print.edit" : "reader.print.add")}</summary>
      <form action={action} className="form" style={{ marginTop: 14 }}>
        <Ids slug={slug} />
        <label className="f">{t("reader.print.name")}<input type="text" name="recipient" required maxLength={80} autoComplete="name" value={v.recipient} onChange={on("recipient")} /></label>
        <label className="f">{t("addr.line1")}<input type="text" name="line1" required minLength={3} maxLength={100} autoComplete="address-line1" value={v.line1} onChange={on("line1")} /></label>
        <label className="f">{t("addr.line2")}<input type="text" name="line2" maxLength={100} autoComplete="address-line2" value={v.line2} onChange={on("line2")} /></label>
        <div className="addr-city">
          <label className="f">{t("addr.postcode")}<input type="text" name="postcode" required maxLength={12} autoComplete="postal-code" value={v.postcode} onChange={on("postcode")} /></label>
          <label className="f">{t("addr.city")}<input type="text" name="city" required maxLength={60} autoComplete="address-level2" value={v.city} onChange={on("city")} /></label>
        </div>
        <label className="f">{t("addr.country")}<select name="country" autoComplete="country" value={v.country} onChange={on("country")}>{addressCountries.map((c) => <option key={c} value={c}>{names.of(c)}</option>)}</select></label>
        <Err state={state} />
        <div><Submit className="pub-btn pub-auto">{t("reader.print.save")}</Submit></div>
      </form>
    </details>
  );
}

export function AcceptProposal({ slug, seen }: { slug: string; seen: string }) {
  const t = useTranslations("reader.print");
  const [state, action] = useActionState(acceptProposal, undefined);
  return <form action={action}><Ids slug={slug} /><input type="hidden" name="seen" value={seen} /><Submit className="pub-btn pub-auto">{t("accept")}</Submit><Err state={state} /></form>;
}

export function PauseForm({ slug, today, max, pause }: { slug: string; today: string; max: string; pause: { from: string; until: string } | null }) {
  const t = useTranslations("reader.print");
  const [state, action] = useActionState(pausePrint, undefined);
  const [from, setFrom] = useState(pause?.from ?? "");
  const [until, setUntil] = useState(pause?.until ?? "");
  return (
    <details>
      <summary>{t(pause ? "pauseEdit" : "pause")}</summary>
      <form action={action} className="form" style={{ marginTop: 14 }}>
        <Ids slug={slug} />
        <label className="f">{t("from")}<input type="date" name="from" required min={pause && pause.from < today ? pause.from : today} max={max} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="f">{t("until")}<input type="date" name="until" required min={from > today ? from : today} max={max} value={until} onChange={(e) => setUntil(e.target.value)} /></label>
        <p className="s">{t("pauseHelp")}</p>
        <Err state={state} />
        <div><Submit className="pub-btn pub-auto">{t("pauseSave")}</Submit></div>
      </form>
    </details>
  );
}

export function ResumeButton({ slug }: { slug: string }) {
  const t = useTranslations("reader.print");
  const [state, action] = useActionState(resumePrint, undefined);
  return <form action={action}><Ids slug={slug} /><Submit className="pub-btn pub-auto">{t("resume")}</Submit><Err state={state} /></form>;
}

export function ReportButton({ slug, id, title }: { slug: string; id: string; title: string }) {
  const t = useTranslations("reader.print");
  const [state, action] = useActionState(reportMissing, undefined);
  return <form action={action}><Ids slug={slug} /><input type="hidden" name="id" value={id} /><Submit className="pub-link" aria-label={`${t("report")} : ${title}`}>{t("report")}</Submit><Err state={state} /></form>;
}
