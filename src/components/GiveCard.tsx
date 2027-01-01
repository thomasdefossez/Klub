"use client";
import { useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { intlLocale, type Locale } from "@/i18n/routing";
import { startDonation } from "@/lib/actions/donations";
import { parseDonation } from "@/lib/donation-rules";
import { euros } from "@/lib/offers";
import { Submit } from "@/components/Submit";

/** Don ponctuel sur la page publique : trois montants proposés ou un montant libre, puis Stripe. */
export function GiveCard({ slug, brand, purpose, amounts, own, partner }: { slug: string; brand: string; purpose: string; amounts: number[]; own: boolean; partner: { name: string; url: string } | null }) {
  const t = useTranslations("pub.give");
  const locale = useLocale() as Locale;
  const [state, action] = useActionState(startDonation, undefined);
  const [picked, setPicked] = useState(amounts[1]);
  const [other, setOther] = useState("");
  const money = (c: number) => euros(intlLocale[locale], c);
  const cents = other.trim() ? parseDonation(other) : picked;
  return (
    <section className="pub-card pub-narrow" id="don" aria-labelledby="don-title">
      <h2 id="don-title">{t("title", { brand })}</h2>
      <p>{purpose}</p>
      {/* onReset bloqué : après une erreur, React remettrait le montant de départ */}
      <form action={action} onReset={(e) => e.preventDefault()} className="stack" style={{ gap: 12 }}>
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="slug" value={slug} />
        <fieldset className="pub-amounts">
          <legend className="sr">{t("amount")}</legend>
          {amounts.map((c) => (
            <label className="pub-chip" key={c}>
              <input type="radio" name="amount" value={c / 100} checked={!other.trim() && picked === c} onChange={() => { setPicked(c); setOther(""); }} />
              {money(c)}
            </label>
          ))}
        </fieldset>
        <label className="f">{t("other")}<input type="text" name="other" inputMode="decimal" maxLength={8} autoComplete="off" value={other} onChange={(e) => setOther(e.target.value)} /></label>
        {own && (
          <label className="pub-receipt">
            <input type="checkbox" name="receipt" />
            <span><b>{t("receipt.ask")}</b><br />{t("receipt.help", { brand })}</span>
          </label>
        )}
        {state?.error && <p className="msg err" role="alert">{t(`err.${state.error}`)}</p>}
        <Submit className="pub-btn">{cents === null ? t("give") : t("giveAmount", { amount: money(cents) })}</Submit>
      </form>
      <p className="s">{t("note")} {t("seen", { brand })}{!own && ` ${t("noReceipt")}`}</p>
      {partner && (
        <div className="pub-partner">
          <b>{t("receipt.want")}</b>
          <p>{t("receipt.partner", { name: partner.name })}</p>
          <a className="pub-link" href={partner.url} rel="noopener noreferrer">{t("receipt.partnerLink", { name: partner.name })}</a>
        </div>
      )}
    </section>
  );
}
