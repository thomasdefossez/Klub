import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { intlLocale, type Locale } from "@/i18n/routing";
import { euros, PER, type Offer } from "@/lib/offers";

export type ShownOffer = Pick<Offer, "kind" | "name" | "price_cents" | "perks" | "intro_price_cents" | "intro_periods" | "print">;

/** Une offre telle que le lecteur la voit : page d'abonnement, aperçu de « Ma page » et création d'une offre. */
export function PubOffer({ offer: o, save = 0, children }: { offer: ShownOffer; /** économie de l'annuel, en % */ save?: number; children: ReactNode }) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const money = (c: number) => euros(intlLocale[locale], c);
  const intro = o.intro_price_cents !== null && o.intro_periods ? { cents: o.intro_price_cents, n: o.intro_periods } : null;
  const badge = intro ? t("pub.welcomeBadge") : o.kind === "year" && save > 0 ? t("pub.saveBadge", { n: save }) : null;
  return (
    <div className={`pub-offer${badge ? " best" : ""}`}>
      {badge && <span className="pub-badge">{badge}</span>}
      <b>{o.name ?? t(`offer.${o.kind}`)}</b>
      {intro ? (
        <>
          <span><span className="pub-price">{money(intro.cents)}</span> <span className="s">{t(`pub.introFor.${o.kind}`, { n: intro.n })}</span></span>
          <span>{t("pub.then", { price: money(o.price_cents) })} {t(PER[o.kind])}</span>
        </>
      ) : (
        <span><span className="pub-price">{money(o.price_cents)}</span> <span className="s">{t(PER[o.kind])}</span></span>
      )}
      {o.perks.length ? <ul className="pub-perks">{o.perks.map((p, i) => <li key={i}>{p}</li>)}</ul> : <span className="s">{t(`offerDesc.${o.kind}`)}</span>}
      {o.print && <span className="s">{t("pub.print")}</span>}
      {children}
    </div>
  );
}
