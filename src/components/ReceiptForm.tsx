"use client";
import { useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { saveReceipts } from "@/lib/actions/donations";
import { CATEGORIES, RECEIPT_MODES, type Category, type Issuer, type ReceiptSettings } from "@/lib/receipt-rules";
import { Submit } from "@/components/Submit";

/** Qui délivre le reçu fiscal d'un don : personne, un organisme habilité, ou le média lui-même. */
export function ReceiptForm({ settings, issuer }: { settings: ReceiptSettings; issuer: Issuer | null }) {
  const t = useTranslations("receipt");
  const c = useTranslations("common");
  const locale = useLocale();
  const [state, action] = useActionState(saveReceipts, undefined);
  const [mode, setMode] = useState(settings.receipt);
  const [category, setCategory] = useState<Category>(issuer?.category ?? "oig");
  const field = (k: Exclude<keyof Issuer, "category">, max: number, example?: string) => (
    <label className="f">{t(`f.${k}`)}<input type="text" name={k} maxLength={max} required defaultValue={issuer?.[k] ?? ""} placeholder={example} aria-invalid={state?.error === k || undefined} /></label>
  );
  return (
    // onReset bloqué : après l'envoi, React remettrait les anciennes valeurs
    <form action={action} onReset={(e) => e.preventDefault()} className="box" id="receipt">
      <input type="hidden" name="locale" value={locale} />
      <h2>{t("title")}</h2>
      <fieldset className="offer-fields">
        <legend className="sr">{t("title")}</legend>
        {RECEIPT_MODES.map((m) => (
          <label className="row" style={{ gap: 10, flexWrap: "nowrap", alignItems: "flex-start" }} key={m}>
            <input type="radio" name="receipt" value={m} checked={mode === m} onChange={() => setMode(m)} style={{ marginTop: 3, flex: "none" }} />
            <span><b>{t(`mode.${m}`)}</b><br /><span className="s">{t(`help.${m}`)}</span></span>
          </label>
        ))}
      </fieldset>
      {mode === "partner" && (
        <div className="offer-fields" style={{ gap: 14 }}>
          <label className="f">{t("f.partner_name")}<input type="text" name="partner_name" maxLength={80} required defaultValue={settings.partner_name ?? ""} placeholder="J’aime l’info" /></label>
          <label className="f">{t("f.partner_url")}<input type="url" name="partner_url" maxLength={300} required defaultValue={settings.partner_url ?? ""} placeholder="https://" /><span className="s">{t("partnerHelp")}</span></label>
        </div>
      )}
      {mode === "own" && (
        <div className="offer-fields" style={{ gap: 14 }}>
          <p className="msg" style={{ margin: 0 }}>{t("warn")}</p>
          <div className="receipt-grid">
            {field("legal_name", 150)}
            {field("identifier", 20, "W751234567")}
            {field("address", 150)}
            <div className="receipt-city">{field("postcode", 5)}{field("city", 100)}</div>
          </div>
          {field("object", 300)}
          <label className="f">{t("f.category")}
            <select name="category" value={category} onChange={(e) => setCategory(e.target.value as Category)}>
              {CATEGORIES.map((k) => <option key={k} value={k}>{t(`cat.${k}`)}</option>)}
            </select>
          </label>
          {category !== "oig" && <label className="f">{t(`detail.${category}`)}<input type="text" name="category_detail" maxLength={200} required defaultValue={issuer?.category_detail ?? ""} /></label>}
          <div className="receipt-grid">
            {field("signer_name", 100)}
            {field("signer_role", 100)}
          </div>
          <label className="f">{t("f.signature")}<input type="file" name="signature" accept="image/png,image/jpeg" required={!issuer} /><span className="s">{t(issuer ? "signatureKept" : "signatureHelp")}</span></label>
          <label className="row" style={{ gap: 10, flexWrap: "nowrap", alignItems: "flex-start" }}><input type="checkbox" name="confirm" required style={{ marginTop: 3, flex: "none" }} /> <b>{t("confirm")}</b></label>
        </div>
      )}
      {state?.error && <p className="msg err" role="alert">{state.error === "failed" ? c("genericError") : t(`err.${state.error}`)}</p>}
      {state?.ok && <p className="msg" role="status">{t("saved")}</p>}
      <div><Submit>{c("save")}</Submit></div>
    </form>
  );
}
