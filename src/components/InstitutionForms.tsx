"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Submit } from "@/components/Submit";
import { saveInstitution, setInstitution, type InstitutionField } from "@/lib/actions/institutions";

/** Création (sans id) ou modification. En cas d'erreur, la saisie est gardée. */
export function InstitutionForm({ id, initial }: { id?: string; initial: Record<InstitutionField, string> }) {
  const t = useTranslations();
  const [state, action] = useActionState(saveInstitution, undefined);
  const v = state?.typed ?? initial;
  return (
    <form action={action} className="stack">
      {id && <input type="hidden" name="id" value={id} />}<input type="hidden" name="locale" value={useLocale()} />
      <label className="f">{t("inst.name")}<input type="text" name="name" required maxLength={80} placeholder={t("inst.nameEx")} autoComplete="off" defaultValue={v.name} /></label>
      <label className="f">{t("inst.domains")}<input type="text" name="domains" required maxLength={2000} placeholder="univ-lacs.fr, etu.univ-lacs.fr" autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby="inst-domains" defaultValue={v.domains} /><span className="hint" id="inst-domains" style={{ fontWeight: 400 }}>{t("inst.domainsHelp")}</span></label>
      <div className="inst-pair">
        <label className="f">{t("inst.seats")}<input type="text" name="seats" maxLength={12} autoComplete="off" inputMode="numeric" defaultValue={v.seats} /><span className="hint" style={{ fontWeight: 400 }}>{t("inst.seatsHelp")}</span></label>
        <label className="f">{t("inst.end")}<input type="date" name="ends_on" required defaultValue={v.ends_on} /></label>
      </div>
      <div><Submit>{t(id ? "common.save" : "inst.open")}</Submit></div>
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{t(state.error === "failed" ? "common.genericError" : `inst.err.${state.error}`)}</p>}
    </form>
  );
}

export function InstitutionButton({ id, action: what, label, className = "ghost" }: { id: string; action: "cut" | "restore" | "extend" | "delete"; label: string; className?: string }) {
  const t = useTranslations("common");
  const [state, action] = useActionState(setInstitution, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} /><input type="hidden" name="locale" value={useLocale()} /><input type="hidden" name="action" value={what} />
      <Submit className={className}>{label}</Submit>
      {state?.error && <p className="msg err" role="alert" style={{ margin: "8px 0 0" }}>{t("genericError")}</p>}
    </form>
  );
}
