"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { saveOffers } from "@/lib/actions/tenant";
import { Submit } from "@/components/Submit";
import { intlLocale, type Locale } from "@/i18n/routing";
import { vatRates, type VatBps } from "@/lib/vat-rules";

type Offer = { kind: "month" | "year" | "trial" | "duo"; price_cents: number; active: boolean; print?: boolean };
const KINDS = ["month", "year", "trial", "duo"] as const;
const DEFAULTS = { month: 799, year: 7900, trial: 100, duo: 300 };
const ON_PAGE = ["month", "year"]; // les seules formules que la page d'abonnement sait vendre aujourd'hui

export function OffersForm({ offers, submitLabel, vat, canEdit = true, print = false }: { offers: Offer[]; submitLabel: string; /** `null` : pas encore choisi */ vat: VatBps | null; canEdit?: boolean; /** option « Envois papier » ouverte */ print?: boolean }) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const [state, action] = useActionState(saveOffers, undefined);
  const money = (cents: number) => new Intl.NumberFormat(intlLocale[locale], { minimumFractionDigits: cents % 100 ? 2 : 0, useGrouping: false }).format(cents / 100);
  const byKind = Object.fromEntries(offers.map((o) => [o.kind, o]));
  return (
    <form action={action} className="stack">
      <input type="hidden" name="locale" value={locale} />
      <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="offers">
          {KINDS.map((k) => {
            const o = byKind[k];
            const on = o ? o.active : k === "month" || k === "year";
            const price = money(o ? o.price_cents : DEFAULTS[k]);
            return (
              <div className="offer" key={k}>
                <label className="row between" style={{ fontWeight: 700 }}>
                  <span className="u">{t(`offer.${k}`)}</span>
                  <span className="row" style={{ gap: 6 }}><span className="s">{t("offer.active")}</span><input type="checkbox" name={`active_${k}`} defaultChecked={on} style={{ width: 22, height: 22, accentColor: "#1B1238" }} /></span>
                </label>
                <span className="s">{t(`offerDesc.${k}`)}</span>
                {!ON_PAGE.includes(k) && <span className="s"><b>{t("offers.notSold")}</b></span>}
                <label className="f">{t("offer.price")}<input type="text" inputMode="decimal" name={`price_${k}`} defaultValue={price} maxLength={8} pattern="[0-9]{1,5}([.,][0-9]{1,2})?" autoComplete="off" /></label>
                {print && <label className="chk"><input type="checkbox" name={`print_${k}`} defaultChecked={!!o?.print} /><span>{t("offer.print")}</span></label>}
              </div>
            );
          })}
        </div>
        <div className="offer" style={{ marginTop: 16, maxWidth: 640 }}>
          <label className="f">{t("vat.title")}
            <select name="vat" defaultValue={vat ?? ""}>
              <option value="">{t("vat.choose")}</option>
              {vatRates.map((r) => <option key={r} value={r}>{t(`vat.r${r}`)}</option>)}
            </select>
          </label>
          {vat === null && <p className="msg" style={{ margin: 0 }}>{t("vat.missing")}</p>}
          <span className="s">{t("vat.help")}</span>
          <span className="s">{t("vat.scope")}</span>
        </div>
      </fieldset>
      {state?.error && <p className="msg err" role="alert">{state.error === "genericError" ? t("common.genericError") : t(`onb.${state.error}`)}</p>}
      {state?.ok && <p className="msg" role="status">{t("offers.saved")}</p>}
      {canEdit && <div><Submit>{submitLabel}</Submit></div>}
    </form>
  );
}
