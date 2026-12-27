"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { saveVat } from "@/lib/actions/offers";
import { Submit } from "@/components/Submit";
import { vatRates, type VatBps } from "@/lib/vat-rules";

/** Taux de TVA du média, le même pour toutes ses offres. `null` : pas encore choisi. */
export function VatFields({ vat }: { vat: VatBps | null }) {
  const t = useTranslations("vat");
  return (
    <>
      <label className="f">{t("title")}
        <select name="vat" defaultValue={vat ?? ""} key={vat ?? ""}>
          <option value="">{t("choose")}</option>
          {vatRates.map((r) => <option key={r} value={r}>{t(`r${r}`)}</option>)}
        </select>
      </label>
      {vat === null && <p className="msg" style={{ margin: 0 }}>{t("missing")}</p>}
      <span className="s">{t("help")}</span>
      <span className="s">{t("scope")}</span>
    </>
  );
}

export function VatForm({ vat, canEdit }: { vat: VatBps | null; canEdit: boolean }) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, action] = useActionState(saveVat, undefined);
  return (
    <form action={action} className="offer" style={{ maxWidth: 640 }}>
      <input type="hidden" name="locale" value={locale} />
      <fieldset disabled={!canEdit} className="offer-fields"><VatFields vat={vat} /></fieldset>
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{t("common.genericError")}</p>}
      {state?.ok && <p className="msg" role="status" style={{ margin: 0 }}>{t("offers.vatSaved")}</p>}
      {canEdit && <div><Submit className="ghost">{t("common.save")}</Submit></div>}
    </form>
  );
}
