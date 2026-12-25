"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CompanyFields } from "@/components/CompanyForm";
import { Submit } from "@/components/Submit";
import { choosePayer, savePayer, type PayerState, type PayerValues } from "@/lib/actions/payers";

function Err({ state }: { state: PayerState }) {
  const t = useTranslations();
  return state?.error ? <p className="msg err" role="alert" style={{ margin: 0 }}>{t(state.error === "fields" ? "payer.err" : state.error === "failed" ? "common.genericError" : `company.err.${state.error}`)}</p> : null;
}
const Ids = ({ id, payer }: { id: string; payer?: string }) => <><input type="hidden" name="id" value={id} /><input type="hidden" name="locale" value={useLocale()} />{payer !== undefined && <input type="hidden" name="payer" value={payer} />}</>;

/** Nouveau payeur (sans payer) ou modification de celui de l'abonné */
export function PayerForm({ id, payer, initial }: { id: string; payer?: string; initial?: PayerValues }) {
  const t = useTranslations();
  const [state, action] = useActionState(savePayer, undefined);
  const v = state?.typed ?? initial;
  return (
    <form action={action} className="stack" autoComplete="off">
      <Ids id={id} payer={payer} />
      <label className="f">{t("payer.name")}<input type="text" name="name" required maxLength={80} defaultValue={v?.name} /></label>
      <label className="f">{t("payer.email")}<input type="email" name="email" required maxLength={120} defaultValue={v?.email} /></label>
      <label className="f">{t("payer.contact")}<input type="text" name="contact" maxLength={80} defaultValue={v?.contact} /></label>
      <label className="f">{t("payer.address")}<textarea name="address" maxLength={400} rows={3} defaultValue={v?.address} /></label>
      <CompanyFields v={v} siret />
      <p className="hint" style={{ margin: 0 }}>{t("company.payerHelp")}</p>
      <div><Submit>{t("common.save")}</Submit></div>
      <Err state={state} />
    </form>
  );
}

export function PickPayer({ id, payers }: { id: string; payers: { id: string; name: string }[] }) {
  const t = useTranslations("payer");
  const [state, action] = useActionState(choosePayer, undefined);
  return (
    <form action={action} className="stack">
      <Ids id={id} />
      <div className="ship-form">
        <label className="f">{t("pick")}<select name="payer" required defaultValue=""><option value="" disabled />{payers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <Submit className="ghost">{t("choose")}</Submit>
      </div>
      <Err state={state} />
    </form>
  );
}

export function PaysAlone({ id, label }: { id: string; label: string }) {
  const [state, action] = useActionState(choosePayer, undefined);
  return <form action={action}><Ids id={id} payer="" /><Submit className="ghost">{label}</Submit><Err state={state} /></form>;
}
