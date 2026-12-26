"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Submit } from "@/components/Submit";
import { answerAssistant, removeAssistant, switchMcp, type McpState } from "@/lib/actions/mcp";

function Problem({ state }: { state: McpState }) {
  const t = useTranslations("common");
  return state?.error ? <p className="msg err" role="alert" style={{ margin: 0 }}>{t("genericError")}</p> : null;
}

export function McpSwitch({ on, linked }: { on: boolean; linked: number }) {
  const t = useTranslations("mcp");
  const [state, action] = useActionState(switchMcp, undefined);
  return (
    <form action={action} onSubmit={(e) => { if (on && linked > 0 && !confirm(t("offConfirm"))) e.preventDefault(); }}>
      <input type="hidden" name="locale" value={useLocale()} /><input type="hidden" name="on" value={on ? "0" : "1"} />
      <Submit className={on ? "ghost danger" : "btn"}>{t(on ? "turnOff" : "turnOn")}</Submit>
      <Problem state={state} />
    </form>
  );
}

export function McpRemove({ id, name }: { id: string; name: string }) {
  const t = useTranslations("mcp");
  const [state, action] = useActionState(removeAssistant, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="locale" value={useLocale()} /><input type="hidden" name="id" value={id} />
      <Submit className="ghost danger" aria-label={t("removeOne", { name })}>{t("remove")}</Submit>
      <Problem state={state} />
    </form>
  );
}

/** L'accord : les chiffres d'office, les abonnés seulement si la personne coche. */
export function McpConsent({ tenant, name, invoices }: { tenant: string; name: string; invoices: boolean }) {
  const t = useTranslations("mcp");
  const [state, action] = useActionState(answerAssistant, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="tenant" value={tenant} />
      <label className="chk"><input type="checkbox" checked disabled readOnly /><span><b>{t("scopeStats")}</b><br /><span className="s">{t("scopeStatsHelp")}</span></span></label>
      <label className="chk"><input type="checkbox" name="people" /><span><b>{t("scopePeople")}</b><br /><span className="s">{t(invoices ? "scopePeopleHelp" : "scopePeopleViewer", { name })}</span></span></label>
      <p className="hint">{t("never")}</p>
      <div className="row">
        <Submit name="answer" value="yes">{t("allow")}</Submit>
        <Submit name="answer" value="no" className="ghost">{t("deny")}</Submit>
      </div>
      <Problem state={state} />
    </form>
  );
}
