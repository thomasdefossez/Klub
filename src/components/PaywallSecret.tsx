"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { generateSecret, type SecretState } from "@/lib/actions/paywall";
import { Copy } from "@/components/DomainCard";
import { Submit } from "@/components/Submit";

// Bouton de création / remplacement de la clé secrète ; la clé n'est affichée qu'une seule fois, juste après.
export function PaywallSecret({ hasSecret, canEdit }: { hasSecret: boolean; canEdit: boolean }) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, action] = useActionState<SecretState, FormData>(generateSecret, undefined);
  if (state?.secret) {
    return (
      <div className="stack" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <code className="key">{state.secret}</code>
          <Copy text={state.secret} />
        </div>
        <p className="msg" role="status">{t("paywall.secretOnce")}</p>
      </div>
    );
  }
  if (!canEdit) return <p className="hint">{t("paywall.readonly")}</p>;
  return (
    <form
      action={action}
      onSubmit={(e) => { if (hasSecret && !confirm(t("paywall.regenConfirm"))) e.preventDefault(); }}
    >
      <input type="hidden" name="locale" value={locale} />
      <Submit className="ghost">{hasSecret ? t("paywall.regenerate") : t("paywall.generate")}</Submit>
      {state?.error && <p className="msg err" role="alert">{state.error === "forbidden" ? t("paywall.err.forbidden") : t("common.genericError")}</p>}
    </form>
  );
}
