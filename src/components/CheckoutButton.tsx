"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { startCheckout } from "@/lib/actions/checkout";
import { Submit } from "@/components/Submit";
import type { Journey } from "@/lib/activity";

export function CheckoutButton({ slug, kind, label, journey }: { slug: string; kind: "month" | "year"; label: string; journey: Journey }) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, action] = useActionState(startCheckout, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="kind" value={kind} />
      {Object.entries(journey).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <Submit className="pub-btn">{label}</Submit>
      {state?.error && <p className="msg err" role="alert">{t(state.error === "unavailable" ? "pub.unavailable" : "common.genericError")}</p>}
    </form>
  );
}
