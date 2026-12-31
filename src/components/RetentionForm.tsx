"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { saveRetention } from "@/lib/actions/offers";
import { GESTURES, REASONS, type RetentionSettings } from "@/lib/retention-rules";
import { Submit } from "@/components/Submit";

export function RetentionForm({ settings, offers, canEdit, paypal }: { settings: RetentionSettings; offers: { id: string; label: string }[]; canEdit: boolean; paypal: boolean }) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, action] = useActionState(saveRetention, undefined);
  return (
    // React vide le formulaire après l'envoi : sans ce blocage, les listes reviendraient à l'ancien choix
    <form action={action} onReset={(e) => e.preventDefault()} className="stack" style={{ gap: 10 }}>
      <input type="hidden" name="locale" value={locale} />
      <fieldset disabled={!canEdit} className="offer-fields">
        <label className="row" style={{ gap: 10, flexWrap: "nowrap" }}><input type="checkbox" name="enabled" defaultChecked={settings.enabled} /> <b>{t("retention.enable")}</b></label>
        {REASONS.map((r) => (
          <label className="f" key={r}>{t(`retention.reason.${r}`)}
            <select name={`on_${r}`} defaultValue={settings[`on_${r}`]}>
              {GESTURES.map((g) => <option key={g} value={g}>{t(`retention.gesture.${g}`)}</option>)}
            </select>
          </label>
        ))}
        <label className="f">{t("retention.offer")}
          <select name="offer_id" defaultValue={offers.some((o) => o.id === settings.offer_id) ? settings.offer_id! : ""}>
            <option value="">{t("retention.choose")}</option>
            {offers.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
          <span className="s">{t("retention.offerHelp")}</span>
        </label>
      </fieldset>
      <span className="s">{t("retention.rules")}{paypal && ` ${t("retention.paypal")}`}</span>
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{t(state.error === "offer" ? "retention.needOffer" : "common.genericError")}</p>}
      {state?.ok && <p className="msg" role="status" style={{ margin: 0 }}>{t("retention.saved")}</p>}
      {canEdit && <div><Submit className="ghost">{t("common.save")}</Submit></div>}
    </form>
  );
}
