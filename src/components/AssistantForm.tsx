"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { saveAssistant } from "@/lib/actions/assistant-settings";
import { Submit } from "@/components/Submit";

export function AssistantForm({ initial }: { initial: { enabled: boolean; support_email: string | null; knowledge: string | null } }) {
  const t = useTranslations("assistSet");
  const locale = useLocale();
  const [state, action, pending] = useActionState(saveAssistant, undefined);
  return (
    // onReset bloqué : React vide le formulaire après l'envoi, la saisie doit rester
    <form action={action} className="stack" onReset={(e) => e.preventDefault()}>
      <input type="hidden" name="locale" value={locale} />
      <label className="row" style={{ gap: 10 }}><input type="checkbox" name="enabled" defaultChecked={initial.enabled} /> {t("enable")}</label>
      <label className="f">
        {t("email")}
        <input type="email" name="support_email" maxLength={120} defaultValue={initial.support_email ?? ""} />
        <span className="s">{t("emailHelp")}</span>
      </label>
      <label className="f">
        {t("knowledge")}
        <textarea name="knowledge" rows={6} maxLength={3000} defaultValue={initial.knowledge ?? ""} placeholder={t("knowledgeEx")} />
        <span className="s">{t("knowledgeHelp")}</span>
      </label>
      <div><Submit>{t("save")}</Submit></div>
      {!pending && state?.error && <p className="msg err" role="alert">{t(`error.${state.error}`)}</p>}
      {!pending && state?.ok && <p className="msg" role="status">{t("saved")}</p>}
    </form>
  );
}
