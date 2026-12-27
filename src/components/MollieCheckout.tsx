"use client";
import { useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { subscribeWithMollie, type BuyerValues } from "@/lib/actions/mollie";
import { Submit } from "@/components/Submit";
import type { Journey } from "@/lib/activity";
import { addressCountries } from "@/lib/validation";

const EMPTY: BuyerValues = { first: "", last: "", email: "", line1: "", line2: "", postcode: "", city: "", country: "FR" };

/** Coordonnées de l'abonné avant la page de paiement de Mollie, qui ne les demande pas. */
export function MollieCheckout({ slug, offer, paper, label, journey }: { slug: string; offer: string; paper: boolean; label: string; journey: Journey }) {
  const t = useTranslations();
  const locale = useLocale();
  const names = new Intl.DisplayNames([locale], { type: "region" });
  const [state, action] = useActionState(subscribeWithMollie, undefined);
  // Champs contrôlés : une erreur ne fait pas perdre la saisie
  const [v, setV] = useState(state?.typed ?? EMPTY);
  const on = (k: keyof BuyerValues) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <form action={action} className="form">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="offer" value={offer} />
      {Object.entries(journey).map(([k, x]) => <input key={k} type="hidden" name={k} value={x} />)}
      <label className="f">{t("pub.buy.first")}<input type="text" name="first" required maxLength={60} autoComplete="given-name" value={v.first} onChange={on("first")} /></label>
      <label className="f">{t("pub.buy.last")}<input type="text" name="last" required maxLength={60} autoComplete="family-name" value={v.last} onChange={on("last")} /></label>
      <label className="f">{t("pub.buy.email")}<input type="email" name="email" required maxLength={120} autoComplete="email" value={v.email} onChange={on("email")} /><span className="s">{t("pub.buy.emailHelp")}</span></label>
      {paper && (
        <>
          <b>{t("pub.buy.address")}</b>
          <label className="f">{t("addr.line1")}<input type="text" name="line1" required minLength={3} maxLength={100} autoComplete="address-line1" value={v.line1} onChange={on("line1")} /></label>
          <label className="f">{t("addr.line2")}<input type="text" name="line2" maxLength={100} autoComplete="address-line2" value={v.line2} onChange={on("line2")} /></label>
          <div className="addr-city">
            <label className="f">{t("addr.postcode")}<input type="text" name="postcode" required maxLength={12} autoComplete="postal-code" value={v.postcode} onChange={on("postcode")} /></label>
            <label className="f">{t("addr.city")}<input type="text" name="city" required maxLength={60} autoComplete="address-level2" value={v.city} onChange={on("city")} /></label>
          </div>
          <label className="f">{t("addr.country")}<select name="country" autoComplete="country" value={v.country} onChange={on("country")}>{addressCountries.map((c) => <option key={c} value={c}>{names.of(c)}</option>)}</select></label>
        </>
      )}
      {state?.error && <p className="msg err" role="alert">{t(state.error === "unavailable" ? "pub.unavailable" : state.error === "failed" ? "reader.notice.error" : `pub.buy.err.${state.error}`)}</p>}
      <Submit className="pub-btn">{label}</Submit>
    </form>
  );
}
