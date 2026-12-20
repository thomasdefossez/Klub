"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { createBrand } from "@/lib/actions/tenant";
import { Submit } from "@/components/Submit";

const KINDS = ["media", "soft", "sport", "box", "learn", "asso"] as const;

export function BrandForm() {
  const t = useTranslations();
  const locale = useLocale();
  const [state, action] = useActionState(createBrand, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="locale" value={locale} />
      <label className="f" style={{ maxWidth: 520 }}>{t("onb.brandName")}<input type="text" name="name" minLength={2} maxLength={60} required autoComplete="organization" /></label>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>{t("onb.kindLabel")}</legend>
        <div className="tiles">
          {KINDS.map((k, i) => (
            <label className="tile" key={k}><input type="radio" name="kind" value={k} defaultChecked={i === 0} />{t(`onb.kind.${k}`)}</label>
          ))}
        </div>
      </fieldset>
      {state?.error && <p className="msg err" role="alert">{state.error === "genericError" ? t("common.genericError") : t("auth.fixFields")}</p>}
      <div><Submit>{t("onb.next")}</Submit></div>
    </form>
  );
}
