"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { replyToRequest, type ReplyState } from "@/lib/actions/requests";
import { Submit } from "@/components/Submit";

export function RequestReply({ id, email, support }: { id: string; email: string; support: string }) {
  const t = useTranslations("req");
  const locale = useLocale();
  const [state, action] = useActionState<ReplyState, FormData>(replyToRequest, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="locale" value={locale} />
      <label className="sr" htmlFor="body">{t("reply")}</label>
      <textarea id="body" name="body" rows={6} maxLength={4000} required defaultValue={state?.draft} aria-describedby="body-help" />
      <p className="hint" id="body-help">{t("replyHelp", { email, support })}</p>
      {state?.error && <p className="msg err" role="alert">{t(state.error === "noAddress" ? "noAddress" : `err.${state.error}`)}</p>}
      {state?.ok && <p className="msg" role="status">{t("sent")}</p>}
      <div><Submit>{t("send")}</Submit></div>
    </form>
  );
}
