"use client";
import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { anonymize, type AnonymizeState } from "@/lib/actions/subscribers";
import { Submit } from "@/components/Submit";

export function AnonymizeCard({ id, name, locale, provider, active }: { id: string; name: string; locale: string; provider: "stripe" | "paypal" | "stancer" | null; active: boolean }) {
  const t = useTranslations("subs.anon");
  const [asking, setAsking] = useState(false);
  const [state, action] = useActionState<AnonymizeState, FormData>(anonymize, undefined);
  return (
    <section className="box">
      <div className="row between">
        <div style={{ flex: "1 1 380px" }}>
          <h2>{asking ? t("ask", { name }) : t("title")}</h2>
          <p className="hint">{t("lead")}</p>
        </div>
        {!asking && <button className="ghost danger" type="button" onClick={() => setAsking(true)}>{t("open")}</button>}
      </div>
      {asking && (
        <form action={action} className="stack">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="locale" value={locale} />
          {provider ? <p className="hint">{t(provider)}</p> : active && <p className="hint">{t("access")}</p>}
          <label className="row" style={{ fontWeight: 700 }}><input type="checkbox" name="sure" required style={{ width: 20, height: 20 }} />{t("sure")}</label>
          {state?.error && <p className="msg err" role="alert">{t(`err.${state.error}`)}</p>}
          <div className="row">
            <button className="ghost" type="button" onClick={() => setAsking(false)}>{t("cancel")}</button>
            <Submit className="ghost danger">{t("yes")}</Submit>
          </div>
        </form>
      )}
    </section>
  );
}
