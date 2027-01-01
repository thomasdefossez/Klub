"use client";
import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { intlLocale, type Locale } from "@/i18n/routing";
import { PubOffer, type ShownOffer } from "@/components/PubOffer";
import type { BrandLayout } from "@/lib/brand";
import { euros, groupOffers, PER, periodsOf, type Period } from "@/lib/offers";

export type OfferItem = { id: string; offer: ShownOffer; /** boutons de paiement, ou leur dessin dans un aperçu */ action: ReactNode };
type Props = { items: OfferItem[]; save: number };

/** Titre et accroche : dans un bandeau de couleur avec les cartes à bascule, sur le fond de la page sinon. */
export function PubIntro({ layout, title, lead }: { layout: BrandLayout; title: string; lead: string | null }) {
  const text = <><h1>{title}</h1>{lead && <p className="lead">{lead}</p>}</>;
  return layout === "toggle" ? <div className="pub-hero">{text}</div> : text;
}

/** Les offres, dans la mise en page choisie par le média. */
export function PubOffers({ layout, ...p }: Props & { layout: BrandLayout }) {
  if (layout === "toggle") return <Toggle {...p} />;
  if (layout === "tabs") return <Tabs {...p} />;
  return <Cards {...p} />;
}

function Cards({ items, save, checks }: Props & { checks?: boolean }) {
  return (
    <div className={`pub-offers${checks ? " pub-checks" : ""}`}>
      {items.map((i) => <PubOffer key={i.id} offer={i.offer} save={save}>{i.action}</PubOffer>)}
    </div>
  );
}

function Toggle({ items, save }: Props) {
  const t = useTranslations();
  const periods = periodsOf(items.map((i) => i.offer));
  const [picked, setPicked] = useState<Period | null>(null);
  const period = picked && periods.includes(picked) ? picked : periods[0];
  return (
    <>
      {periods.length > 1 && (
        <div className="pub-switch" role="group" aria-label={t("pub.period")}>
          {periods.map((k) => (
            <button key={k} type="button" aria-pressed={k === period} onClick={() => setPicked(k)}>
              {t(`offer.${k}`)}{k === "year" && save > 0 && <span className="pub-badge">{t("pub.saveBadge", { n: save })}</span>}
            </button>
          ))}
        </div>
      )}
      <Cards items={items.filter((i) => i.offer.kind === period)} save={save} checks />
    </>
  );
}

function Tabs({ items, save }: Props) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const uid = useId();
  const groups = groupOffers(items.map((i) => ({ ...i.offer, item: i })));
  const [tab, setTab] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const at = Math.min(tab, groups.length - 1);
  const group = groups[at];
  if (!group) return null;
  const { item, ...o } = group.offers.find((x) => x.item.id === picked) ?? group.offers[0]!;
  const money = (c: number) => euros(intlLocale[locale], c);
  const label = (name: string | null) => name ?? t("reader.subscription");
  const price = (x: ShownOffer) => x.intro_price_cents !== null && x.intro_periods
    ? { now: `${money(x.intro_price_cents)} ${t(`pub.introFor.${x.kind}`, { n: x.intro_periods })}`, then: `${t("pub.then", { price: money(x.price_cents) })} ${t(PER[x.kind])}` }
    : { now: `${money(x.price_cents)} ${t(PER[x.kind])}`, then: null };
  // Flèches, Début et Fin : le clavier parcourt les onglets comme partout ailleurs
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const last = groups.length - 1;
    const to = e.key === "ArrowRight" ? (at === last ? 0 : at + 1) : e.key === "ArrowLeft" ? (at === 0 ? last : at - 1) : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (to === null) return;
    e.preventDefault();
    setTab(to);
    e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[to]?.focus();
  };
  const many = groups.length > 1;
  return (
    <div className="pub-tabs">
      {many && (
        <div className="pub-tablist" role="tablist" aria-label={t("pub.choose")} onKeyDown={keys}>
          {groups.map((g, i) => (
            <button key={g.name ?? ""} type="button" role="tab" id={`${uid}t${i}`} aria-controls={`${uid}p`} aria-selected={i === at} tabIndex={i === at ? 0 : -1} onClick={() => setTab(i)}>
              <b>{label(g.name)}</b>
              <span>{price(g.offers[0]!).now}</span>
            </button>
          ))}
        </div>
      )}
      <div className="pub-panel" {...(many && { role: "tabpanel", id: `${uid}p`, "aria-labelledby": `${uid}t${at}` })}>
        <div className="pub-detail pub-checks">
          <h2>{label(group.name)}</h2>
          {o.perks.length ? <ul className="pub-perks">{o.perks.map((p, i) => <li key={i}>{p}</li>)}</ul> : <p>{t(`offerDesc.${o.kind}`)}</p>}
          {o.print && <p className="s">{t("pub.print")}</p>}
        </div>
        <div className="pub-pay">
          <fieldset>
            <legend>{t("pub.period")}</legend>
            {group.offers.map((x) => (
              <label key={x.item.id} className="pub-rate">
                <input type="radio" name={`${uid}r`} checked={x.item.id === item.id} onChange={() => setPicked(x.item.id)} />
                <span>
                  <span>{t(`offer.${x.kind}`)}{x.kind === "year" && save > 0 && <span className="pub-badge">{t("pub.saveBadge", { n: save })}</span>}</span>
                  <b>{price(x).now}</b>
                  {price(x).then && <span className="s">{price(x).then}</span>}
                </span>
              </label>
            ))}
          </fieldset>
          <div className="pub-act" key={item.id}>{item.action}</div>
        </div>
      </div>
    </div>
  );
}
