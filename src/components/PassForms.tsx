"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { answerPass, leavePass } from "@/lib/actions/pass";
import { Submit } from "@/components/Submit";

/** La réponse du propriétaire, sur les règles affichées (`version`) : si elles ont changé entre-temps, son accord est refusé. */
export function PassAnswer({ id, version, site, canDecline }: { id: string; version: number; site: string; canDecline: boolean }) {
  const t = useTranslations("pass");
  const [state, action] = useActionState(answerPass, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="locale" value={useLocale()} /><input type="hidden" name="pass" value={id} /><input type="hidden" name="version" value={version} />
      <label className="f">{t("site")}<input key={state?.site} type="text" name="site" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={300} placeholder="www.lemedia.fr" defaultValue={state?.site ?? site} /><span className="hint">{t("siteHelp")}</span></label>
      {state?.error && <p className="msg err" role="alert">{t(`err.${state.error}`)}</p>}
      <div className="row">
        <Submit name="answer" value="yes">{t("accept")}</Submit>
        {canDecline && <Submit name="answer" value="no" className="ghost">{t("decline")}</Submit>}
      </div>
    </form>
  );
}

export function PassLeave({ id }: { id: string }) {
  const t = useTranslations("pass");
  const [state, action] = useActionState(leavePass, undefined);
  return (
    <form action={action} onSubmit={(e) => { if (!confirm(t("leaveConfirm"))) e.preventDefault(); }}>
      <input type="hidden" name="locale" value={useLocale()} /><input type="hidden" name="pass" value={id} />
      <Submit className="ghost danger">{t("leave")}</Submit>
      {state?.error && <p className="msg err" role="alert">{t("err.failed")}</p>}
    </form>
  );
}
