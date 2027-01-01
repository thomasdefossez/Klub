"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { askReport, deleteReport, refreshReport } from "@/lib/actions/reports";
import { Submit } from "@/components/Submit";

const IDEAS = ["plan", "why", "money", "arrivals"] as const;

/** Une question, ou une idée toute prête : la carte s'ajoute en tête de liste. */
export function ReportAsk() {
  const t = useTranslations("report");
  const locale = useLocale();
  const [state, action, pending] = useActionState(askReport, undefined);
  return (
    <form action={action} className="rep-ask" key={state?.done ?? 0}>
      <input type="hidden" name="locale" value={locale} />
      <label className="f" htmlFor="rep-q">{t("askLabel")}</label>
      <div className="rep-field">
        <input id="rep-q" type="text" name="question" maxLength={300} autoComplete="off" placeholder={t("askEx")} defaultValue={state?.draft} key={state?.draft} />
        <Submit>{t("ask")}</Submit>
      </div>
      <div className="chips">
        {IDEAS.map((k) => <button key={k} type="submit" name="suggestion" value={t(`idea.${k}`)} className="chip" disabled={pending}>{t(`idea.${k}`)}</button>)}
      </div>
      {pending && <p className="msg" role="status">{t("working")}</p>}
      {!pending && state?.error && <p className="msg err" role="alert">{t(`err.${state.error}`)}</p>}
    </form>
  );
}

export function ReportTools({ id, title }: { id: string; title: string }) {
  const t = useTranslations("report");
  const locale = useLocale();
  const [state, action, pending] = useActionState(refreshReport, undefined);
  return (
    <>
      <div className="row rep-tools">
        <form action={action}>
          <input type="hidden" name="locale" value={locale} /><input type="hidden" name="id" value={id} />
          <Submit className="rep-link" aria-label={`${t("refresh")} : ${title}`}>{pending ? t("refreshing") : t("refresh")}</Submit>
        </form>
        <form action={deleteReport}>
          <input type="hidden" name="locale" value={locale} /><input type="hidden" name="id" value={id} />
          <Submit className="rep-link" aria-label={`${t("remove")} : ${title}`}>{t("remove")}</Submit>
        </form>
      </div>
      {!pending && state?.error && <p className="msg err" role="alert">{t(`err.${state.error}`)}</p>}
    </>
  );
}
