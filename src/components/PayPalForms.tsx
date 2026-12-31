"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Submit } from "@/components/Submit";
import { removePayPal, savePayPalKeys, startPayPal, togglePayPal } from "@/lib/actions/paypal";
import type { Journey } from "@/lib/activity";

const Locale = () => <input type="hidden" name="locale" value={useLocale()} />;

/** Page d'abonnement : à côté du paiement par carte. */
export function PayPalButton({ slug, offer, journey, main }: { slug: string; offer: string; journey: Journey; /** seul moyen de paiement */ main: boolean }) {
  const t = useTranslations();
  const [state, action] = useActionState(startPayPal, undefined);
  return (
    <form action={action} className="stack">
      <Locale />
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="offer" value={offer} />
      {Object.entries(journey).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <Submit className={main ? "pub-btn" : "pub-btn alt"}>{t("pub.paypal.button")}</Submit>
      {state?.error && <p className="msg err" role="alert">{t(state.error === "unavailable" ? "pub.unavailable" : "reader.notice.error")}</p>}
    </form>
  );
}

export function PayPalKeys({ again }: { again: boolean }) {
  const t = useTranslations("paypal");
  const [state, action] = useActionState(savePayPalKeys, undefined);
  return (
    <form action={action} className="stack" autoComplete="off">
      <Locale />
      <label className="f">{t("client")}<input type="text" name="client" required maxLength={130} spellCheck={false} autoComplete="off" /></label>
      <label className="f">{t("secret")}<input type="password" name="secret" required maxLength={130} spellCheck={false} autoComplete="new-password" /></label>
      <p className="hint" style={{ margin: 0 }}>{t("secretHelp")}</p>
      <div><Submit>{t(again ? "replace" : "connect")}</Submit></div>
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{t(`err.${state.error}`)}</p>}
      {state?.ok && <p className="msg" role="status" style={{ margin: 0 }}>{t("ok")}</p>}
    </form>
  );
}

export function PayPalToggle({ on }: { on: boolean }) {
  const t = useTranslations("paypal");
  const [state, action] = useActionState(togglePayPal, undefined);
  return <form action={action}><Locale /><input type="hidden" name="on" value={on ? "0" : "1"} /><Submit className="ghost">{t(on ? "hide" : "show")}</Submit>{state?.error && <p className="msg err" role="alert">{t(`err.${state.error}`)}</p>}</form>;
}

export function PayPalRemove() {
  const t = useTranslations("paypal");
  const [state, action] = useActionState(removePayPal, undefined);
  return <form action={action}><Locale /><Submit className="ghost danger">{t("remove")}</Submit>{state?.error && <p className="msg err" role="alert">{t(`err.${state.error}`)}</p>}</form>;
}
