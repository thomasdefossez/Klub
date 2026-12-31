"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { forgetSignup } from "@/lib/actions/paywall";
import { Submit } from "@/components/Submit";

// Adresses recueillies par l'infolettre : les récupérer, ou effacer celle d'un lecteur qui le demande.
export function NewsletterCard({ count, forget }: { count: number; forget: boolean }) {
  const t = useTranslations("paywall.nl");
  const tc = useTranslations("common");
  const locale = useLocale();
  const [state, action] = useActionState(forgetSignup, undefined);
  return (
    <section className="box">
      <h2>{t("title")}</h2>
      <p style={{ margin: 0 }}>{t("count", { n: count })}</p>
      {count > 0 && <div><a className="ghost" href="/api/paywall/newsletter/export" download>{t("export")}</a></div>}
      <p className="hint">{t("hint")}</p>
      {forget && (
        <details>
          <summary>{t("forget")}</summary>
          <form action={action} className="pv-form" style={{ marginTop: 12 }}>
            <input type="hidden" name="locale" value={locale} />
            <label className="f">{t("forgetEmail")}<input type="email" name="email" maxLength={120} required /></label>
            <Submit className="ghost danger">{t("forgetGo")}</Submit>
          </form>
        </details>
      )}
      <div role="status">
        {state?.done && <p className="msg" style={{ margin: 0 }}>{t(state.done === "yes" ? "forgotten" : "unknown")}</p>}
        {state?.error && <p className="msg err" style={{ margin: 0 }}>{tc("genericError")}</p>}
      </div>
    </section>
  );
}
