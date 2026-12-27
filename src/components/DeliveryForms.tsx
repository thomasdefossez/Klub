"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Submit } from "@/components/Submit";
import { closeStatement, markMissed, placeStop, removeCarrier, replaceCarrier, saveCarrier, type DeliveryState } from "@/lib/actions/delivery";

const Locale = () => <input type="hidden" name="locale" value={useLocale()} />;
function Result({ state }: { state: DeliveryState }) {
  const t = useTranslations();
  if (state?.error) return <p className="msg err" role="alert" style={{ margin: 0 }}>{t(state.error === "failed" ? "common.genericError" : `delivery.err.${state.error}`)}</p>;
  return state?.ok ? <p className="msg ok" role="status" style={{ margin: 0 }}>{t("delivery.saved")}</p> : null;
}

/** Sans porteur : création. « rate » est déjà écrit dans la langue de la page. */
export function CarrierForm({ carrier, rate = "" }: { carrier?: { id: string; name: string; postcodes: string[] }; rate?: string }) {
  const t = useTranslations("delivery");
  const [state, action] = useActionState(saveCarrier, undefined);
  return (
    <form action={action} className="stack">
      <Locale />{carrier && <input type="hidden" name="id" value={carrier.id} />}
      <div className="ship-form">
        <label className="f">{t("name")}<input type="text" name="name" required maxLength={80} defaultValue={carrier?.name} autoComplete="off" /></label>
        <label className="f">{t("rate")}<input type="text" name="rate" inputMode="decimal" maxLength={7} defaultValue={rate} placeholder={t("rateExample")} autoComplete="off" /></label>
      </div>
      <label className="f">{t("postcodes")}<input type="text" name="postcodes" maxLength={400} defaultValue={carrier?.postcodes.join(", ")} placeholder="80000, 80090" autoComplete="off" /></label>
      <p className="hint">{t("postcodesHelp")}</p>
      <div><Submit>{t(carrier ? "save" : "add")}</Submit></div>
      <Result state={state} />
    </form>
  );
}

export function RemoveCarrier({ id }: { id: string }) {
  const t = useTranslations("delivery");
  const [state, action] = useActionState(removeCarrier, undefined);
  return (
    <details>
      <summary>{t("remove")}</summary>
      <form action={action} className="stack" style={{ marginTop: 10 }}>
        <Locale /><input type="hidden" name="id" value={id} />
        <p className="hint">{t("removeHelp")}</p>
        <div><Submit className="ghost danger">{t("removeYes")}</Submit></div>
        <Result state={state} />
      </form>
    </details>
  );
}

export type Choice = { id: string; name: string };

/** Rang dans la tournée : les autres se décalent. */
export function StopForm({ subscriber, stop, max, name }: { subscriber: string; stop: number; max: number; name: string }) {
  const t = useTranslations("delivery");
  const [state, action] = useActionState(placeStop, undefined);
  return (
    <form action={action} className="stop-form">
      <Locale /><input type="hidden" name="subscriber" value={subscriber} /><input type="hidden" name="how" value="keep" />
      <input type="number" name="stop" required min={1} max={max} defaultValue={stop} aria-label={t("stopOf", { name })} />
      <Submit className="ghost" aria-label={`${t("move")} : ${name}`}>{t("move")}</Submit>
      {state?.error && <Result state={state} />}
    </form>
  );
}

/** Fiche de l'abonné : son porteur, la poste, ou selon son code postal. */
export function ServedBy({ subscriber, value, auto, carriers }: { subscriber: string; value: string; auto: string; carriers: Choice[] }) {
  const t = useTranslations("delivery");
  const [state, action] = useActionState(placeStop, undefined);
  return (
    <form action={action} className="stack">
      <Locale /><input type="hidden" name="subscriber" value={subscriber} />
      <div className="ship-form">
        <label className="f">{t("servedBy")}
          <select name="how" defaultValue={value}>
            <option value="auto">{auto}</option>
            {carriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="post">{t("post")}</option>
          </select>
        </label>
        <Submit className="ghost">{t("save")}</Submit>
      </div>
      <Result state={state} />
    </form>
  );
}

export function MissedButton({ id, missed, name }: { id: string; missed: boolean; name: string }) {
  const t = useTranslations("delivery");
  const [state, action] = useActionState(markMissed, undefined);
  const label = t(missed ? "missedUndo" : "missed");
  return <form action={action} className="noprint"><Locale /><input type="hidden" name="id" value={id} /><input type="hidden" name="missed" value={missed ? "0" : "1"} /><Submit className="ghost" aria-label={`${label} : ${name}`}>{label}</Submit><Result state={state} /></form>;
}

export function ReplaceForm({ mailing, sector, carrier, carriers }: { mailing: string; sector: string; carrier: string; carriers: Choice[] }) {
  const t = useTranslations("delivery");
  const [state, action] = useActionState(replaceCarrier, undefined);
  return (
    <form action={action} className="stack noprint">
      <Locale /><input type="hidden" name="mailing" value={mailing} /><input type="hidden" name="sector" value={sector} />
      <div className="ship-form">
        <label className="f">{t("doneBy")}<select name="carrier" defaultValue={carrier}>{carriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <Submit className="ghost">{t("save")}</Submit>
      </div>
      <Result state={state} />
    </form>
  );
}

export function CloseStatement({ id, month, closed }: { id: string; month: string; closed: boolean }) {
  const t = useTranslations("delivery");
  const [state, action] = useActionState(closeStatement, undefined);
  return <form action={action} className="noprint"><Locale /><input type="hidden" name="id" value={id} /><input type="hidden" name="month" value={month} /><input type="hidden" name="closed" value={closed ? "0" : "1"} /><Submit className={closed ? "ghost" : "btn"}>{t(closed ? "reopen" : "close")}</Submit><Result state={state} /></form>;
}

export function PrintButton({ children }: { children: React.ReactNode }) {
  return <button type="button" className="btn noprint" onClick={() => window.print()}>{children}</button>;
}
