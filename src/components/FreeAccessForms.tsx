"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Submit } from "@/components/Submit";
import { changeFreeUntil, offerAccess } from "@/lib/actions/free-access";

/** Offrir un accès à une personne. En cas d'erreur, la saisie est gardée. */
export function OfferAccessForm({ until }: { until: string }) {
  const t = useTranslations("free");
  const [state, action] = useActionState(offerAccess, undefined);
  const v = state?.typed;
  return (
    <form action={action} className="stack">
      <input type="hidden" name="locale" value={useLocale()} />
      <label className="f">{t("email")}<input type="email" name="email" required maxLength={120} autoComplete="off" defaultValue={v?.email} /></label>
      <div className="inst-pair">
        <label className="f">{t("first")}<input type="text" name="first_name" maxLength={60} autoComplete="off" defaultValue={v?.first_name} /></label>
        <label className="f">{t("last")}<input type="text" name="last_name" maxLength={60} autoComplete="off" defaultValue={v?.last_name} /></label>
      </div>
      <label className="f">{t("until")}<input type="date" name="until" defaultValue={v?.until ?? until} /><span className="hint" style={{ fontWeight: 400 }}>{t("untilHelp")}</span></label>
      <div><Submit>{t("give")}</Submit></div>
      {state && <p className="msg err" role="alert" style={{ margin: 0 }}>{t(`err.${state.error}`)}</p>}
    </form>
  );
}

export function FreeUntilForm({ id, until }: { id: string; until: string }) {
  const t = useTranslations();
  const [state, action] = useActionState(changeFreeUntil, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="locale" value={useLocale()} />
      <label className="f">{t("free.until")}<input type="date" name="until" defaultValue={until} /><span className="hint" style={{ fontWeight: 400 }}>{t("free.untilHelp")}</span></label>
      <div><Submit className="ghost">{t("common.save")}</Submit></div>
      {state && <p className="msg err" role="alert" style={{ margin: 0 }}>{t(`free.err.${state.error}`)}</p>}
    </form>
  );
}
