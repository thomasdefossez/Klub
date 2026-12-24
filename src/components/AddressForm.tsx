"use client";
import { useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { confirmAddress, deleteAddress, saveAddress, type AddressState } from "@/lib/actions/address";
import { addressCountries } from "@/lib/validation";
import type { AddressRow } from "@/components/AddressCard";
import { Submit } from "@/components/Submit";

function Err({ state }: { state: AddressState }) {
  const t = useTranslations();
  if (!state?.error) return null;
  return <p className="msg err" role="alert" style={{ margin: 0 }}>{state.error === "fields" ? t("addr.errFields") : t("common.genericError")}</p>;
}

function Ids({ id }: { id: string }) {
  const locale = useLocale();
  return <><input type="hidden" name="id" value={id} /><input type="hidden" name="locale" value={locale} /></>;
}

export function ConfirmAddress({ id, proposal }: { id: string; proposal: boolean }) {
  const t = useTranslations("addr");
  const [state, action] = useActionState(confirmAddress, undefined);
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row">
        {proposal && <form action={action}><Ids id={id} /><input type="hidden" name="use" value="proposal" /><Submit className="ghost">{t("useProposal")}</Submit></form>}
        <form action={action}><Ids id={id} /><input type="hidden" name="use" value="entered" /><Submit className="ghost">{t("keepMine")}</Submit></form>
      </div>
      <Err state={state} />
    </div>
  );
}

export function AddressForm({ id, address, print, name }: { id: string; address: AddressRow | null; print: boolean; name: string }) {
  const t = useTranslations("addr");
  const locale = useLocale();
  const [state, action] = useActionState(saveAddress, undefined);
  const [delState, delAction] = useActionState(deleteAddress, undefined);
  const names = new Intl.DisplayNames([locale], { type: "region" });
  // Champs contrôlés : une erreur ne fait pas perdre la saisie
  const [v, setV] = useState({ recipient: address?.recipient ?? "", line1: address?.line1 ?? "", line2: address?.line2 ?? "", postcode: address?.postcode ?? "", city: address?.city ?? "", country: address?.country ?? "FR" });
  const on = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <details>
      <summary>{address ? t("edit") : t("add")}</summary>
      <form action={action} className="form" style={{ marginTop: 14 }} autoComplete="off">
        <Ids id={id} />
        {print && <label className="f">{t("recipient")}<input type="text" name="recipient" maxLength={80} placeholder={name} value={v.recipient} onChange={on("recipient")} /></label>}
        <label className="f">{t("line1")}<input type="text" name="line1" required minLength={3} maxLength={100} value={v.line1} onChange={on("line1")} /></label>
        <label className="f">{t("line2")}<input type="text" name="line2" maxLength={100} value={v.line2} onChange={on("line2")} /></label>
        <div className="addr-city">
          <label className="f">{t("postcode")}<input type="text" name="postcode" required maxLength={12} value={v.postcode} onChange={on("postcode")} /></label>
          <label className="f">{t("city")}<input type="text" name="city" required maxLength={60} value={v.city} onChange={on("city")} /></label>
        </div>
        <label className="f">{t("country")}<select name="country" value={v.country} onChange={on("country")}>{addressCountries.map((c) => <option key={c} value={c}>{names.of(c)}</option>)}</select></label>
        <Err state={state} />
        <div><Submit>{t("save")}</Submit></div>
      </form>
      {address && <form action={delAction} style={{ marginTop: 14 }}><Ids id={id} /><Submit className="ghost danger">{t("delete")}</Submit><Err state={delState} /></form>}
    </details>
  );
}
