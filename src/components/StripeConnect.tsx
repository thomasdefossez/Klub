"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { connectStripe } from "@/lib/actions/stripe";
import { Submit } from "@/components/Submit";

export function StripeConnect({ started }: { started: boolean }) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, action] = useActionState(connectStripe, undefined);
  return (
    <form action={action} className="box" style={{ maxWidth: 640 }}>
      <input type="hidden" name="locale" value={locale} />
      <div className="row" style={{ alignItems: "center", gap: 12 }}>
        <span aria-hidden style={{ width: 42, height: 42, borderRadius: 999, border: "2px solid var(--ink)", background: "#635BFF", color: "#fff", display: "grid", placeItems: "center", fontWeight: 800 }}>S</span>
        <div><b>Stripe</b><div className="s">{t("stripe.line")}</div></div>
      </div>
      <p>{t("stripe.explain")}</p>
      {state?.error && <p className="msg err" role="alert">{t(`stripe.err.${state.error}`)}</p>}
      <div><Submit>{started ? t("stripe.resume") : t("stripe.connect")}</Submit></div>
    </form>
  );
}
