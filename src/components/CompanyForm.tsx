"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Submit } from "@/components/Submit";
import { saveCompany } from "@/lib/actions/company";
import type { CompanyIds } from "@/lib/company-ids";

export function CompanyFields({ v, siret = false }: { v?: CompanyIds; siret?: boolean }) {
  const t = useTranslations("company");
  return (
    <div className="inst-pair">
      <label className="f">{t(siret ? "siret" : "siren")}<input type="text" name="siren" maxLength={24} inputMode="numeric" autoComplete="off" defaultValue={v?.siren} /></label>
      <label className="f">{t("vat")}<input type="text" name="vat_number" maxLength={24} autoCapitalize="characters" autoComplete="off" spellCheck={false} defaultValue={v?.vat_number} /></label>
    </div>
  );
}

/** Numéros du média (sans id) ou d'une organisation abonnée. */
export function CompanyForm({ id, initial }: { id?: string; initial: CompanyIds & { legal_name?: string } }) {
  const t = useTranslations();
  const [state, action] = useActionState(saveCompany, undefined);
  const v = state?.typed ?? initial;
  return (
    <form action={action} className="stack">
      {id && <input type="hidden" name="id" value={id} />}<input type="hidden" name="locale" value={useLocale()} />
      {!id && <label className="f">{t("company.legalName")}<input type="text" name="legal_name" maxLength={120} autoComplete="organization" defaultValue={v.legal_name} /><span className="hint" style={{ fontWeight: 400 }}>{t("company.legalHelp")}</span></label>}
      <CompanyFields v={v} siret={!!id} />
      <div><Submit className={id ? "ghost" : "btn"}>{t("common.save")}</Submit></div>
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{t(state.error === "failed" ? "common.genericError" : `company.err.${state.error}`)}</p>}
      {state?.ok && <p className="msg" role="status" style={{ margin: 0 }}>{t("company.saved")}</p>}
    </form>
  );
}
