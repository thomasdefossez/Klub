"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { chooseProvider, linkMollie } from "@/lib/actions/mollie";
import { Submit } from "@/components/Submit";

export function LinkMollie({ label, from, main }: { label: string; from: "account" | "onboarding"; main?: boolean }) {
  const t = useTranslations("payset.err");
  const [state, action] = useActionState(linkMollie, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="locale" value={useLocale()} />
      <input type="hidden" name="from" value={from} />
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{t(state.error)}</p>}
      <div><Submit className={main ? undefined : "ghost"}>{label}</Submit></div>
    </form>
  );
}

export function ChooseProvider({ to, label }: { to: "stripe" | "mollie"; label: string }) {
  const t = useTranslations("payset.err");
  const [state, action] = useActionState(chooseProvider, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="locale" value={useLocale()} />
      <input type="hidden" name="to" value={to} />
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{t(state.error)}</p>}
      <div><Submit className="ghost">{label}</Submit></div>
    </form>
  );
}
