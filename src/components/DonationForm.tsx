"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { saveDonations } from "@/lib/actions/donations";
import { PURPOSE_MAX, type DonationSettings } from "@/lib/donation-rules";
import { Submit } from "@/components/Submit";

export function DonationForm({ settings, canEdit }: { settings: DonationSettings; canEdit: boolean }) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, action] = useActionState(saveDonations, undefined);
  const shown = (c: number) => (c % 100 ? (c / 100).toFixed(2) : String(c / 100)).replace(".", locale === "en" ? "." : ",");
  return (
    // onReset bloqué : après l'envoi, React remettrait les anciennes valeurs
    <form action={action} onReset={(e) => e.preventDefault()} className="box">
      <input type="hidden" name="locale" value={locale} />
      <fieldset disabled={!canEdit} className="offer-fields" style={{ gap: 14 }}>
        <label className="row" style={{ gap: 10, flexWrap: "nowrap" }}><input type="checkbox" name="enabled" defaultChecked={settings.enabled} /> <b>{t("donate.enable")}</b></label>
        <label className="f">{t("donate.purpose")}
          <textarea name="purpose" maxLength={PURPOSE_MAX} defaultValue={settings.purpose ?? ""} placeholder={t("donate.purposeExample")} />
          <span className="s">{t("donate.purposeHelp")}</span>
        </label>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ padding: "0 0 6px", fontWeight: 700 }}>{t("donate.amounts")}</legend>
          <div className="don-amounts">
            {settings.amounts.map((c, n) => <input key={n} type="text" inputMode="decimal" name={`amount_${n}`} maxLength={8} required defaultValue={shown(c)} aria-label={t("donate.amountN", { n: n + 1 })} />)}
          </div>
          <span className="s">{t("donate.amountsHelp")}</span>
        </fieldset>
      </fieldset>
      {state?.error && <p className="msg err" role="alert">{state.error === "failed" ? t("common.genericError") : t(`donate.err.${state.error}`)}</p>}
      {state?.ok && <p className="msg" role="status">{t("donate.saved")}</p>}
      {canEdit ? <div><Submit>{t("common.save")}</Submit></div> : <p className="s">{t("brand.readonly")}</p>}
    </form>
  );
}
