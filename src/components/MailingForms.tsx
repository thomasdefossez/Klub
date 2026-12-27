"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Submit } from "@/components/Submit";
import { closeReport, createMailing, lockMailing, returnCopy, type MailingState } from "@/lib/actions/mailings";

function Err({ state }: { state: MailingState }) {
  const t = useTranslations();
  if (!state?.error) return null;
  return <p className="msg err" role="alert" style={{ margin: 0 }}>{t(state.error === "failed" ? "common.genericError" : `mailing.err.${state.error}`)}</p>;
}
const Ids = ({ id }: { id?: string }) => <>{id && <input type="hidden" name="id" value={id} />}<input type="hidden" name="locale" value={useLocale()} /></>;

export function NewMailing({ today }: { today: string }) {
  const t = useTranslations("mailing");
  const [state, action] = useActionState(createMailing, undefined);
  return (
    <form action={action} className="stack">
      <Ids />
      <div className="ship-form">
        <label className="f">{t("issue")}<input type="text" name="title" required maxLength={80} placeholder={t("issueExample")} autoComplete="off" /></label>
        <label className="f">{t("shipOn")}<input type="date" name="ship_on" required defaultValue={today} /></label>
        <Submit>{t("prepare")}</Submit>
      </div>
      <Err state={state} />
    </form>
  );
}

export function LockMailing({ id, n }: { id: string; n: number }) {
  const t = useTranslations("mailing");
  const [state, action] = useActionState(lockMailing, undefined);
  return <form action={action} className="stack"><Ids id={id} /><div><Submit>{t("lock", { n })}</Submit></div><Err state={state} /></form>;
}

export function ReturnButton({ id, returned, name }: { id: string; returned: boolean; name: string }) {
  const t = useTranslations("mailing");
  const [state, action] = useActionState(returnCopy, undefined);
  const label = t(returned ? "returnUndo" : "return");
  return <form action={action}><Ids id={id} /><input type="hidden" name="returned" value={returned ? "0" : "1"} /><Submit className="ghost" aria-label={`${label} : ${name}`}>{label}</Submit><Err state={state} /></form>;
}

export function ReportButtons({ id, name }: { id: string; name: string }) {
  const t = useTranslations("mailing");
  const [state, action] = useActionState(closeReport, undefined);
  return (
    <form action={action} className="row">
      <Ids id={id} />
      <Submit className="ghost" name="resent" value="1" aria-label={`${t("resent")} : ${name}`}>{t("resent")}</Submit>
      <Submit className="ghost" name="resent" value="0" aria-label={`${t("dismiss")} : ${name}`}>{t("dismiss")}</Submit>
      <Err state={state} />
    </form>
  );
}
