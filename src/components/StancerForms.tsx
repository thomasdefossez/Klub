"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Submit } from "@/components/Submit";
import { removeStancer, saveStancerKey, toggleStancer } from "@/lib/actions/stancer";

const Locale = () => <input type="hidden" name="locale" value={useLocale()} />;

export function StancerKey({ again }: { again: boolean }) {
  const t = useTranslations("stancer");
  const [state, action] = useActionState(saveStancerKey, undefined);
  return (
    <form action={action} className="stack" autoComplete="off">
      <Locale />
      <label className="f">{t("key")}<input type="password" name="key" required maxLength={130} spellCheck={false} autoComplete="new-password" /></label>
      <p className="hint" style={{ margin: 0 }}>{t("keyHelp")}</p>
      <div><Submit>{t(again ? "replace" : "connect")}</Submit></div>
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{t(`err.${state.error}`)}</p>}
      {state?.ok && <p className="msg" role="status" style={{ margin: 0 }}>{t("ok")}</p>}
    </form>
  );
}

export function StancerToggle({ on }: { on: boolean }) {
  const t = useTranslations("stancer");
  const [state, action] = useActionState(toggleStancer, undefined);
  return <form action={action}><Locale /><input type="hidden" name="on" value={on ? "0" : "1"} /><Submit className="ghost">{t(on ? "stop" : "use")}</Submit>{state?.error && <p className="msg err" role="alert">{t(`err.${state.error}`)}</p>}</form>;
}

export function StancerRemove() {
  const t = useTranslations("stancer");
  const [state, action] = useActionState(removeStancer, undefined);
  return <form action={action}><Locale /><Submit className="ghost danger">{t("remove")}</Submit>{state?.error && <p className="msg err" role="alert">{t(`err.${state.error}`)}</p>}</form>;
}
