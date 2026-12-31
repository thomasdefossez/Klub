"use client";
import { startTransition, useActionState, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { savePaywallSettings } from "@/lib/actions/paywall";
import type { GiftStats } from "@/lib/gifts";
import { FREE_MAX, GIFT_DEFAULT, GIFT_LINK_DAYS, GIFT_MAX, GIFT_SEATS, KEEP_MAX, LAYOUTS, MODES, type PaywallSettings } from "@/lib/paywall-settings";
import { PaywallPreview } from "@/components/PaywallPreview";

type Texts = { headline: string; message: string; button: string; nl_headline: string };

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  const t = useTranslations("paywall.set");
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label={t("less")} disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
      <output>{value}</output>
      <button type="button" aria-label={t("more")} disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
    </div>
  );
}

// Réglages à gauche, vrai rendu à droite. Rien n'est en ligne tant que le média n'a pas enregistré.
export function PaywallStudio({ initial, defaults, canEdit, gifts }: { initial: PaywallSettings; defaults: Texts; canEdit: boolean; gifts: GiftStats | null }) {
  const t = useTranslations("paywall.set");
  const tc = useTranslations("common");
  const locale = useLocale();
  const [s, setS] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof savePaywallSettings>>, fd: FormData) => {
    const sent = s;
    const r = await savePaywallSettings(prev, fd);
    if (r?.ok) setSaved(sent);
    return r;
  }, undefined);
  const [after, setAfter] = useState(false);
  const set = (v: Partial<PaywallSettings>) => setS((x) => ({ ...x, ...v }));
  const dirty = (Object.keys(s) as (keyof PaywallSettings)[]).some((k) => (s[k] || "") !== (saved[k] || ""));
  const nlSub = useTranslations("pw")("nlSub", { n: s.free_articles });
  const text = (k: keyof Texts) => s[k]?.trim() || defaults[k];

  return (
    <div className="studio paywall-studio">
      <form
        className="box"
        onSubmit={(e) => {
          e.preventDefault();
          // Tous les réglages partent, même ceux que le mode choisi n'affiche pas.
          const fd = new FormData();
          fd.set("locale", locale);
          for (const [k, v] of Object.entries(s)) fd.set(k, String(v ?? ""));
          startTransition(() => action(fd));
        }}
      >
        <fieldset disabled={!canEdit || pending} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <h2>{t("mode")}</h2>
          <div className="chips" role="radiogroup" aria-label={t("mode")}>
            {MODES.map((m) => (
              <label className="chip" key={m}>
                <input type="radio" name="mode" value={m} checked={s.mode === m} onChange={() => set({ mode: m })} />
                {t(`modes.${m}`)}
              </label>
            ))}
          </div>
          <p className="hint">{t(`modeHint.${s.mode}`)}</p>
          {s.mode !== "strict" && (
            <>
              <strong>{t("free")}</strong>
              <Stepper label={t("free")} value={s.free_articles} min={1} max={FREE_MAX} onChange={(n) => set({ free_articles: n })} />
            </>
          )}
          <strong>{t("open")}</strong>
          {(["open_social", "open_search"] as const).map((k) => (
            <label className="chk" key={k}><input type="checkbox" checked={s[k]} onChange={(e) => set({ [k]: e.target.checked })} />{t(k)}</label>
          ))}

          <h2>{t("gift")}</h2>
          <label className="chk"><input type="checkbox" checked={s.gift_per_month > 0} onChange={(e) => set({ gift_per_month: e.target.checked ? saved.gift_per_month || GIFT_DEFAULT : 0 })} />{t("giftOn")}</label>
          {s.gift_per_month > 0 && (
            <>
              <p className="hint">{t("giftHint", { days: GIFT_LINK_DAYS, seats: GIFT_SEATS })}</p>
              <strong>{t("giftMax")}</strong>
              <Stepper label={t("giftMax")} value={s.gift_per_month} min={1} max={GIFT_MAX} onChange={(n) => set({ gift_per_month: n })} />
            </>
          )}
          {!!gifts?.gifts && <p className="s">{t("giftStats", { ...gifts })}</p>}

          {s.mode === "newsletter" && (
            <>
              <h2>{t("nlTexts")}</h2>
              <label className="f">{t("headline")}<input type="text" name="nl_headline" maxLength={80} value={s.nl_headline ?? ""} placeholder={defaults.nl_headline} onFocus={() => setAfter(false)} onChange={(e) => set({ nl_headline: e.target.value })} /></label>
              <label className="f">{t("message")}<textarea name="nl_message" maxLength={200} value={s.nl_message ?? ""} placeholder={nlSub} onFocus={() => setAfter(false)} onChange={(e) => set({ nl_message: e.target.value })} /></label>
            </>
          )}
          <h2>{t(s.mode === "newsletter" ? "subTexts" : "texts")}</h2>
          <label className="f">{t("headline")}<input type="text" name="headline" maxLength={80} value={s.headline ?? ""} placeholder={defaults.headline} onFocus={() => setAfter(true)} onChange={(e) => set({ headline: e.target.value })} /></label>
          <label className="f">{t("message")}<textarea name="message" maxLength={200} value={s.message ?? ""} placeholder={defaults.message} onFocus={() => setAfter(true)} onChange={(e) => set({ message: e.target.value })} /></label>
          <label className="f">{t("button")}<input type="text" name="button" maxLength={30} value={s.button ?? ""} placeholder={defaults.button} onFocus={() => setAfter(true)} onChange={(e) => set({ button: e.target.value })} /></label>
          <p className="hint">{t("textsHint")}</p>

          <h2>{t("layout")}</h2>
          <div className="chips" role="radiogroup" aria-label={t("layout")}>
            {LAYOUTS.map((l) => (
              <label className="chip" key={l}>
                <input type="radio" name="layout" value={l} checked={s.layout === l} onChange={() => set({ layout: l })} />
                {t(`layouts.${l}`)}
              </label>
            ))}
          </div>
          {s.layout === "modal" && <p className="hint">{t("modalHint")}</p>}

          <h2>{t("keep")}</h2>
          <Stepper label={t("keep")} value={s.keep_paragraphs} min={1} max={KEEP_MAX} onChange={(n) => set({ keep_paragraphs: n })} />
        </fieldset>
        <p className="hint">{t.rich("look", { a: (c) => <Link href={`/${locale}/app/brand`}>{c}</Link> })}</p>
        {canEdit ? <div><button className="btn" type="submit" disabled={!dirty || pending}>{tc("save")}</button></div> : <p className="s">{t("readonly")}</p>}
        <div role="status">
          {state?.ok && !dirty && <p className="msg" style={{ margin: 0 }}>{t("saved")}</p>}
          {state?.error && !pending && <p className="msg err" style={{ margin: 0 }}>{state.error === "forbidden" ? t("readonly") : tc("genericError")}</p>}
        </div>
      </form>
      <PaywallPreview
        live={{
          keep: s.keep_paragraphs,
          layout: s.layout,
          ask: s.mode === "newsletter" && !after,
          t: { headline: text("headline"), sub: text("message"), subscribe: text("button"), nlHeadline: text("nl_headline"), nlSub: s.nl_message?.trim() || nlSub },
        }}
      >
        {s.mode === "metered" && <p className="hint">{t("meteredView", { n: s.free_articles })}</p>}
        {s.mode === "newsletter" && (
          <div className="chips" role="group" aria-label={t("view")}>
            {[false, true].map((v) => (
              <button key={String(v)} type="button" className="chip pv-device" aria-pressed={after === v} onClick={() => setAfter(v)}>{t(v ? "viewAfter" : "viewEmail")}</button>
            ))}
          </div>
        )}
      </PaywallPreview>
    </div>
  );
}
