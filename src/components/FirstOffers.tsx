"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { saveFirstOffers } from "@/lib/actions/tenant";
import { Submit } from "@/components/Submit";
import { VatFields } from "@/components/VatFields";
import type { VatBps } from "@/lib/vat-rules";

const FIRST = [["month", "7,99"], ["year", "79"]] as const;

/** Mise en route : deux prix et la TVA. Les autres offres se créent dans l'onglet Offres. */
export function FirstOffers({ vat }: { vat: VatBps | null }) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, action] = useActionState(saveFirstOffers, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="locale" value={locale} />
      <div className="offers">
        {FIRST.map(([k, price]) => (
          <div className="offer" key={k}>
            <label className="row between" style={{ fontWeight: 700 }}>
              <span className="u">{t(`offer.${k}`)}</span>
              <span className="row" style={{ gap: 6 }}><span className="s">{t("offer.active")}</span><input type="checkbox" name={`active_${k}`} defaultChecked style={{ width: 22, height: 22, accentColor: "#1B1238" }} /></span>
            </label>
            <span className="s">{t(`offerDesc.${k}`)}</span>
            <label className="f">{t("offer.price")}<input type="text" inputMode="decimal" name={`price_${k}`} defaultValue={price} maxLength={8} pattern="[0-9]{1,5}([.,][0-9]{1,2})?" autoComplete="off" /></label>
          </div>
        ))}
      </div>
      <div className="offer" style={{ maxWidth: 640 }}><VatFields vat={vat} /></div>
      {state?.error && <p className="msg err" role="alert">{state.error === "genericError" ? t("common.genericError") : t(`onb.${state.error}`)}</p>}
      <div><Submit>{t("onb.next")}</Submit></div>
    </form>
  );
}
