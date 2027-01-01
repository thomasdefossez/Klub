"use client";
import { useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Submit } from "@/components/Submit";
import { connectSuperPdp, disconnectSuperPdp, followEInvoices, saveEInvoiceIban, saveEInvoicePrefix, sendEInvoice, type InvoiceValues } from "@/lib/actions/superpdp";

const Locale = () => <input type="hidden" name="locale" value={useLocale()} />;

export function LinkSuperPdp() {
  const t = useTranslations();
  const [state, action] = useActionState(connectSuperPdp, undefined);
  return <form action={action}><Locale /><Submit>{t("einv.link")}</Submit>{state?.error && <p className="msg err" role="alert">{t("common.genericError")}</p>}</form>;
}
export function UnlinkSuperPdp() {
  const t = useTranslations();
  const [state, action] = useActionState(disconnectSuperPdp, undefined);
  return <form action={action}><Locale /><Submit className="ghost danger">{t("einv.unlink")}</Submit>{state?.error && <p className="msg err" role="alert">{t("common.genericError")}</p>}</form>;
}

/** Sans facture : relire l'état de toutes. Avec : déclarer son paiement. */
export function FollowButton({ invoice, label }: { invoice?: string; label: string }) {
  const t = useTranslations();
  const [state, action] = useActionState(followEInvoices, undefined);
  return (
    <form action={action}>
      <Locale />{invoice && <input type="hidden" name="invoice" value={invoice} />}
      <Submit className="ghost">{label}</Submit>
      {state?.error && <p className="msg err" role="alert">{t(state.error === "link" ? "einv.err.link" : "common.genericError")}</p>}
    </form>
  );
}

/** `id` : identifiant de la future facture, neuf à chaque affichage. Renvoyer le même formulaire ne crée pas de deuxième facture. */
export function InvoiceForm({ id, subscriber, initial, rate, sandbox, iban }: { id: string; subscriber: string; initial: InvoiceValues; rate: string; sandbox: boolean; iban: string }) {
  const t = useTranslations("einv");
  const common = useTranslations("common");
  const [state, action] = useActionState(sendEInvoice, undefined);
  const v = state?.typed ?? initial;
  return (
    <form action={action} className="stack" autoComplete="off">
      <Locale /><input type="hidden" name="id" value={id} /><input type="hidden" name="subscriber" value={subscriber} />
      <label className="f">{t("buyer")}<input type="text" name="name" required maxLength={80} defaultValue={v.name} /></label>
      <div className="inst-pair">
        <label className="f">{t("siren")}<input type="text" name="siren" required maxLength={24} inputMode="numeric" defaultValue={v.siren} /></label>
        <label className="f">{t("address")}<input type="text" name="address" required={sandbox} maxLength={120} spellCheck={false} placeholder={sandbox ? "315143296_…" : undefined} defaultValue={v.address} /></label>
      </div>
      <p className="hint" style={{ margin: 0 }}>{t(sandbox ? "addressSandbox" : "addressHelp")}</p>
      <label className="f">{t("line1")}<input type="text" name="line1" required maxLength={120} defaultValue={v.line1} /></label>
      <div className="inst-pair">
        <label className="f">{t("postcode")}<input type="text" name="postcode" required maxLength={5} inputMode="numeric" defaultValue={v.postcode} /></label>
        <label className="f">{t("city")}<input type="text" name="city" required maxLength={60} defaultValue={v.city} /></label>
      </div>
      <label className="f">{t("label")}<input type="text" name="label" required maxLength={120} defaultValue={v.label} /></label>
      <div className="inst-pair">
        <label className="f">{t("from")}<input type="date" name="from" defaultValue={v.from} /></label>
        <label className="f">{t("to")}<input type="date" name="to" defaultValue={v.to} /></label>
      </div>
      <div className="inst-pair">
        <label className="f">{t("amount")}<input type="text" name="amount" required maxLength={14} inputMode="decimal" defaultValue={v.amount} /><span className="hint" style={{ fontWeight: 400 }}>{t("amountHelp", { rate })}</span></label>
        <label className="f">{t("due")}<input type="date" name="due" required defaultValue={v.due} /></label>
      </div>
      <p style={{ margin: 0 }}><span className="s">{t("iban")}</span><br /><b style={{ overflowWrap: "anywhere" }}>{iban}</b><br /><span className="hint">{t("ibanFixed")}</span></p>
      <p className="hint" style={{ margin: 0 }}>{t(sandbox ? "sendSandbox" : "sendHelp")}</p>
      <div><Submit>{t("send")}</Submit></div>
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0, overflowWrap: "anywhere" }}>{state.error === "failed" ? common("genericError") : t(`err.${state.error}`)}{state.detail && <><br /><span className="s">{state.detail}</span></>}</p>}
      {state?.ok && <p className="msg" role="status" style={{ margin: 0 }}>{t("sent", { number: state.ok })}</p>}
    </form>
  );
}

/** Mon compte : l'IBAN de toutes les factures électroniques. */
export function IbanForm({ iban }: { iban: string }) {
  const t = useTranslations();
  const [state, action] = useActionState(saveEInvoiceIban, undefined);
  return (
    <form action={action} className="stack" autoComplete="off">
      <Locale />
      <label className="f">{t("einv.iban")}<input type="text" name="iban" required maxLength={42} spellCheck={false} defaultValue={state?.typed ?? iban} /></label>
      <p className="hint" style={{ margin: 0 }}>{t("einv.ibanHelp")}</p>
      <div><Submit className="ghost">{t("common.save")}</Submit></div>
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{state.error === "iban" ? t("einv.err.iban") : t("common.genericError")}</p>}
      {state?.ok && <p className="msg" role="status" style={{ margin: 0 }}>{t("einv.ibanSaved")}</p>}
    </form>
  );
}

/** Mon compte : les lettres au début des numéros de facture, jusqu'à la première vraie facture. */
export function PrefixForm({ prefix, year }: { prefix: string; year: string }) {
  const t = useTranslations();
  const [state, action] = useActionState(saveEInvoicePrefix, undefined);
  const [v, setV] = useState(prefix);
  return (
    <form action={action} className="stack" autoComplete="off">
      <Locale />
      <label className="f">{t("einv.prefix")}<input type="text" name="prefix" required minLength={2} maxLength={8} spellCheck={false} autoCapitalize="characters" value={v} onChange={(e) => setV(e.target.value.toUpperCase())} /></label>
      <p className="hint" style={{ margin: 0 }}>{t("einv.prefixHelp", { number: `${v.trim() || "…"}-${year}-0001` })}</p>
      <div><Submit className="ghost">{t("common.save")}</Submit></div>
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{state.error === "failed" ? t("common.genericError") : t(`einv.prefixErr.${state.error}`)}</p>}
      {state?.ok && <p className="msg" role="status" style={{ margin: 0 }}>{t("einv.prefixSaved")}</p>}
    </form>
  );
}
