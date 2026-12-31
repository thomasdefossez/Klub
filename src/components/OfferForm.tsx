"use client";
import { startTransition, useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { saveOffer } from "@/lib/actions/offers";
import { PubOffer } from "@/components/PubOffer";
import { PubShell } from "@/components/PubShell";
import type { Brand } from "@/lib/brand";
import { INTRO_PERIODS, NAME_MAX, PERIODS, PERK_MAX, PRINT_BY, type Offer, type Period, type PrintBy } from "@/lib/offers";
import { parsePriceCents } from "@/lib/validation";
import { intlLocale, type Locale } from "@/i18n/routing";

type Draft = { kind: Period; name: string; price: string; intro: boolean; introPrice: string; introPeriods: number; perks: string[]; link: boolean; print: boolean; by: PrintBy };
const MODELS = ["month", "year", "intro", "link"] as const;
type Model = (typeof MODELS)[number];

type Props = { /** offre à modifier */ id?: string; /** offre de départ, à modifier ou à dupliquer */ from?: Offer; /** option « Envois papier » ouverte */ print: boolean; /** option « Portage » ouverte */ delivery: boolean; brand: Brand; brandName: string; logo: string | null };

export function OfferForm({ id, from, print, delivery, brand, brandName, logo }: Props) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const [state, action, pending] = useActionState(saveOffer, undefined);
  const amount = (cents: number) => new Intl.NumberFormat(intlLocale[locale], { minimumFractionDigits: cents % 100 ? 2 : 0, useGrouping: false }).format(cents / 100);
  const pad = (perks: string[]) => [0, 1, 2].map((i) => perks[i] ?? "");

  const model = (m: Model): Draft => {
    const all = t("offers.perkAll"), free = t("offers.perkFree");
    const base: Draft = { kind: "month", name: t("offer.month"), price: amount(799), intro: false, introPrice: amount(100), introPeriods: 1, perks: pad([all, free]), link: false, print: false, by: "auto" };
    if (m === "year") return { ...base, kind: "year", name: t("offer.year"), price: amount(7900), perks: pad([all]) };
    if (m === "intro") return { ...base, name: t("offers.discovery"), intro: true };
    if (m === "link") return { ...base, name: t("offers.reduced"), price: amount(399), link: true };
    return base;
  };
  const start = (o: Offer): Draft => {
    const name = o.name ?? t(`offer.${o.kind}`);
    return {
      kind: o.kind, name: id ? name : t("offers.copyOf", { name }).slice(0, NAME_MAX), price: amount(o.price_cents),
      intro: o.intro_price_cents !== null, introPrice: amount(o.intro_price_cents ?? 100), introPeriods: o.intro_periods ?? 1,
      perks: pad(o.perks), link: o.link_only, print: o.print, by: o.print_by,
    };
  };
  const [picked, setPicked] = useState<Model | null>(from ? null : "month");
  const [d, setD] = useState<Draft>(() => (from ? start(from) : model("month")));
  const set = (x: Partial<Draft>) => setD((v) => ({ ...v, ...x }));
  const price = parsePriceCents(d.price) ?? 0;

  return (
    <>
      {!from && (
        <section className="stack" style={{ gap: 12 }}>
          <h2>{t("offers.models")}</h2>
          <div className="tiles">
            {MODELS.map((m) => (
              <button type="button" className="tile model" key={m} aria-pressed={picked === m} onClick={() => { setPicked(m); setD(model(m)); }}>
                <span>{m === "intro" ? t("offers.discovery") : m === "link" ? t("offers.reduced") : t(`offer.${m}`)}</span>
                <span className="s">{t(`offers.model.${m}`)}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <div className="studio">
        {/* Envoi à la main : React viderait le formulaire après une erreur */}
        <form className="box" noValidate onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => action(fd)); }}>
          <input type="hidden" name="locale" value={locale} />
          {id && <input type="hidden" name="id" value={id} />}
          {id && <input type="hidden" name="kind" value={d.kind} />}
          <label className="f">{t("offers.name")}<input type="text" name="name" maxLength={NAME_MAX} autoComplete="off" value={d.name} onChange={(e) => set({ name: e.target.value })} /></label>
          <div className="pair">
            <label className="f">{t("offer.price")}<input type="text" inputMode="decimal" name="price" maxLength={8} autoComplete="off" value={d.price} onChange={(e) => set({ price: e.target.value })} /></label>
            <label className="f">{t("offers.paid")}
              <select name={id ? undefined : "kind"} disabled={!!id} value={d.kind} onChange={(e) => { const kind = e.target.value as Period; set({ kind, introPeriods: 1 }); }}>
                {PERIODS.map((p) => <option key={p} value={p}>{t(`offers.every.${p}`)}</option>)}
              </select>
            </label>
          </div>
          {id && <p className="s">{t("offers.keep")}</p>}
          <label className="chk"><input type="checkbox" name="intro" checked={d.intro} onChange={(e) => set({ intro: e.target.checked })} /><span><b>{t("offers.intro")}</b><br /><span className="s">{t("offers.introHelp")}</span></span></label>
          {d.intro && (
            <div className="pair">
              <label className="f">{t("offers.introPrice")}<input type="text" inputMode="decimal" name="intro_price" maxLength={8} autoComplete="off" value={d.introPrice} onChange={(e) => set({ introPrice: e.target.value })} /></label>
              <label className="f">{t("offers.during")}
                <select name="intro_periods" value={d.introPeriods} onChange={(e) => set({ introPeriods: Number(e.target.value) })}>
                  {INTRO_PERIODS[d.kind].map((n) => <option key={n} value={n}>{t(`offers.len.${d.kind}`, { n })}</option>)}
                </select>
              </label>
            </div>
          )}
          <fieldset className="offer-fields">
            <legend>{t("offers.perks")}</legend>
            {d.perks.map((p, i) => (
              <input key={i} type="text" name={`perk_${i}`} maxLength={PERK_MAX} autoComplete="off" aria-label={t("offers.perkN", { n: i + 1 })} placeholder={t("offers.optional")} value={p} onChange={(e) => set({ perks: d.perks.map((x, j) => (j === i ? e.target.value : x)) })} />
            ))}
          </fieldset>
          {print && <label className="chk"><input type="checkbox" name="print" checked={d.print} onChange={(e) => set({ print: e.target.checked })} /><b>{t("offer.print")}</b></label>}
          {print && delivery && d.print && (
            <label className="f">{t("offers.printBy")}
              <select name="print_by" value={d.by} onChange={(e) => set({ by: e.target.value as PrintBy })}>
                {PRINT_BY.map((b) => <option key={b} value={b}>{t(`offers.by.${b}`)}</option>)}
              </select>
              <span className="s">{t(`offers.byHelp.${d.by}`)}</span>
            </label>
          )}
          <label className="chk"><input type="checkbox" name="link_only" checked={d.link} onChange={(e) => set({ link: e.target.checked })} /><span><b>{t("offers.link")}</b><br /><span className="s">{t("offers.linkHelp")}</span></span></label>
          {state?.error && <p className="msg err" role="alert">{state.error === "failed" ? t("common.genericError") : t(`offers.err.${state.error}`)}</p>}
          <div><button type="submit" className="btn" disabled={pending} aria-busy={pending}>{t(id ? "common.save" : "offers.sell")}</button></div>
        </form>
        <div className="preview stack" style={{ gap: 8 }}>
          <h2>{t("offers.preview")}</h2>
          <PubShell brand={brand} name={brandName} logo={logo} preview>
            <PubOffer offer={{ kind: d.kind, name: d.name.trim() || t(`offer.${d.kind}`), price_cents: price, perks: d.perks.map((p) => p.trim()).filter(Boolean), intro_price_cents: d.intro ? (parsePriceCents(d.introPrice) ?? 0) : null, intro_periods: d.intro ? d.introPeriods : null, print: print && d.print }}>
              <span className="pub-btn" aria-hidden="true">{t("pub.subscribe")}</span>
            </PubOffer>
          </PubShell>
        </div>
      </div>
    </>
  );
}
