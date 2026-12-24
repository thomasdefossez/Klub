"use client";
import { startTransition, useActionState, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { savePaywallSettings } from "@/lib/actions/paywall";
import { KEEP_MAX, LAYOUTS, type PaywallSettings } from "@/lib/paywall-settings";
import { PaywallPreview } from "@/components/PaywallPreview";

type Texts = { headline: string; message: string; button: string };

function Stepper({ name, label, value, min, max, onChange }: { name: string; label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  const t = useTranslations("paywall.set");
  return (
    <div className="stepper" role="group" aria-label={label}>
      <input type="hidden" name={name} value={value} />
      <button type="button" aria-label={t("less")} disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
      <output>{value}</output>
      <button type="button" aria-label={t("more")} disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
    </div>
  );
}

// Réglages à gauche, vrai rendu à droite. Rien n'est en ligne tant que le média n'a pas enregistré.
export function PaywallStudio({ initial, defaults, canEdit }: { initial: PaywallSettings; defaults: Texts; canEdit: boolean }) {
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
  const set = (v: Partial<PaywallSettings>) => setS((x) => ({ ...x, ...v }));
  const dirty = (Object.keys(s) as (keyof PaywallSettings)[]).some((k) => (s[k] || "") !== (saved[k] || ""));
  const text = (k: keyof Texts) => s[k]?.trim() || defaults[k];

  return (
    <div className="studio paywall-studio">
      <form
        className="box"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startTransition(() => action(fd));
        }}
      >
        <input type="hidden" name="locale" value={locale} />
        <fieldset disabled={!canEdit || pending} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <h2>{t("texts")}</h2>
          <label className="f">{t("headline")}<input type="text" name="headline" maxLength={80} value={s.headline ?? ""} placeholder={defaults.headline} onChange={(e) => set({ headline: e.target.value })} /></label>
          <label className="f">{t("message")}<textarea name="message" maxLength={200} value={s.message ?? ""} placeholder={defaults.message} onChange={(e) => set({ message: e.target.value })} /></label>
          <label className="f">{t("button")}<input type="text" name="button" maxLength={30} value={s.button ?? ""} placeholder={defaults.button} onChange={(e) => set({ button: e.target.value })} /></label>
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
          <Stepper name="keep_paragraphs" label={t("keep")} value={s.keep_paragraphs} min={1} max={KEEP_MAX} onChange={(n) => set({ keep_paragraphs: n })} />
        </fieldset>
        <p className="hint">{t.rich("look", { a: (c) => <Link href={`/${locale}/app/brand`}>{c}</Link> })}</p>
        {canEdit ? <div><button className="btn" type="submit" disabled={!dirty || pending}>{tc("save")}</button></div> : <p className="s">{t("readonly")}</p>}
        <div role="status">
          {state?.ok && !dirty && <p className="msg" style={{ margin: 0 }}>{t("saved")}</p>}
          {state?.error && !pending && <p className="msg err" style={{ margin: 0 }}>{state.error === "forbidden" ? t("readonly") : tc("genericError")}</p>}
        </div>
      </form>
      <PaywallPreview live={{ keep: s.keep_paragraphs, layout: s.layout, t: { headline: text("headline"), sub: text("message"), subscribe: text("button") } }} />
    </div>
  );
}
