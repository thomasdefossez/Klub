"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { startCheckout } from "@/lib/actions/checkout";
import { Submit } from "@/components/Submit";

export function CheckoutButton({ slug, kind, label }: { slug: string; kind: "month" | "year"; label: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, action] = useActionState(startCheckout, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="kind" value={kind} />
      <Submit className="pub-btn">{label}</Submit>
      {state?.error && <p className="msg err" role="alert">{t(state.error === "unavailable" ? "pub.unavailable" : "common.genericError")}</p>}
    </form>
  );
}
