"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { invite } from "@/lib/actions/team";
import { Submit } from "@/components/Submit";

export function InviteForm() {
  const t = useTranslations();
  const locale = useLocale();
  const [state, action] = useActionState(invite, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="locale" value={locale} />
      <span style={{ fontWeight: 700 }}>{t("acc.invite")}</span>
      <div className="row">
        <label className="sr" htmlFor="inv">{t("acc.inviteEmail")}</label>
        <input id="inv" type="email" name="email" maxLength={120} required placeholder={t("acc.inviteEmail")} style={{ flex: "1 1 240px" }} />
        <label className="sr" htmlFor="role">{t("acc.role")}</label>
        <select id="role" name="role" defaultValue="manager" style={{ width: "auto" }}>
          <option value="admin">{t("role.admin")}</option>
          <option value="manager">{t("role.manager")}</option>
          <option value="viewer">{t("role.viewer")}</option>
        </select>
        <Submit>{t("acc.inviteBtn")}</Submit>
      </div>
      {state?.error && <p className="msg err" role="alert">{state.error === "fixFields" ? t("auth.fixFields") : t("common.genericError")}</p>}
      {state?.link && (
        <div className="msg" role="status">
          {t("acc.inviteLink", { email: state.email ?? "" })}
          <code className="link">{state.link}</code>
        </div>
      )}
    </form>
  );
}
