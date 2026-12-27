"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Submit } from "@/components/Submit";
import { extendLicence, saveOrganization, type OrganizationValues } from "@/lib/actions/institutions";

/** Création (sans id) ou modification d'une organisation et de sa licence. En cas d'erreur, la saisie est gardée. */
export function OrganizationForm({ id, initial, papers }: { id?: string; initial: OrganizationValues; /** formules papier du média ; vide : pas de papier */ papers: { id: string; label: string }[] }) {
  const t = useTranslations();
  const [state, action] = useActionState(saveOrganization, undefined);
  const v = state?.typed ?? initial;
  const plain = { fontWeight: 400 };
  return (
    <form action={action} className="stack">
      {id && <input type="hidden" name="id" value={id} />}<input type="hidden" name="locale" value={useLocale()} />
      <label className="f">{t("inst.name")}<input type="text" name="name" required maxLength={80} placeholder={t("inst.nameEx")} autoComplete="off" defaultValue={v.name} /></label>
      <div className="inst-pair">
        <label className="f">{t("inst.contactFirst")}<input type="text" name="first_name" maxLength={60} autoComplete="off" defaultValue={v.first_name} /></label>
        <label className="f">{t("inst.contactLast")}<input type="text" name="last_name" maxLength={60} autoComplete="off" defaultValue={v.last_name} /></label>
      </div>
      <label className="f">{t("inst.contactEmail")}<input type="email" name="email" required maxLength={120} autoComplete="off" defaultValue={v.email} /></label>
      <label className="f">{t("inst.domains")}<input type="text" name="domains" required maxLength={2000} placeholder="univ-lacs.fr, etu.univ-lacs.fr" autoComplete="off" autoCapitalize="none" spellCheck={false} defaultValue={v.domains} /><span className="hint" style={plain}>{t("inst.domainsHelp")}{id && ` ${t("inst.editHelp")}`}</span></label>
      <div className="inst-pair">
        <label className="f">{t("inst.seats")}<input type="text" name="seats" maxLength={12} autoComplete="off" inputMode="numeric" defaultValue={v.seats} /><span className="hint" style={plain}>{t("inst.seatsHelp")}</span></label>
        <label className="f">{t("inst.end")}<input type="date" name="ends_on" required defaultValue={v.ends_on} /></label>
      </div>
      {papers.length ? (
        <label className="f">{t("inst.paper")}
          <select key={v.offer} name="offer" defaultValue={v.offer}><option value="">{t("inst.paperNo")}</option>{papers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
          {!id && <span className="hint" style={plain}>{t("inst.paperHelp")}</span>}
        </label>
      ) : <input type="hidden" name="offer" value={v.offer} />}
      <div><Submit>{t(id ? "common.save" : "inst.open")}</Submit></div>
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{t(state.error === "failed" ? "common.genericError" : `inst.err.${state.error}`)}</p>}
    </form>
  );
}

export function ExtendButton({ id }: { id: string }) {
  const t = useTranslations();
  const [state, action] = useActionState(extendLicence, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} /><input type="hidden" name="locale" value={useLocale()} />
      <Submit>{t("inst.extend")}</Submit>
      {state?.error && <p className="msg err" role="alert" style={{ margin: "8px 0 0" }}>{t("common.genericError")}</p>}
    </form>
  );
}
