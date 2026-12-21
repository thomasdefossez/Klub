"use client";
import { useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { removeLogo, saveBrand, suggestFromPrompt, uploadLogo, type AiState, type BrandState } from "@/lib/actions/brand";
import { CORNERS, FONTS, HEX, contrast, inkOn, type Brand } from "@/lib/brand";
import { PubShell } from "@/components/PubShell";
import { Submit } from "@/components/Submit";

type Offer = { kind: "month" | "year"; price: string };
// Palettes de départ : un clic, puis on ajuste
const PRESETS: [string, string, string][] = [
  ["#1B1238", "#FF5CA8", "#FFFFFF"],
  ["#0B3D2E", "#E9C46A", "#FAF7F0"],
  ["#0A2540", "#00B3A4", "#F6F9FC"],
  ["#B4002D", "#111111", "#FFFFFF"],
  ["#111111", "#FFD23F", "#FFFDF5"],
  ["#F4F1EA", "#E76F51", "#14161F"],
];

function Feedback({ state }: { state: BrandState }) {
  const t = useTranslations();
  if (!state) return null;
  if (state.ok) return <p className="msg" role="status">{t("brand.saved")}</p>;
  const k = state.error ?? "genericError";
  return <p className="msg err" role="alert">{k === "genericError" ? t("common.genericError") : t(`brand.err.${k}`)}</p>;
}

export function BrandStudio({ initial, name, logo, offers, canEdit, aiReady }: { initial: Brand; name: string; logo: string | null; offers: Offer[]; canEdit: boolean; aiReady: boolean }) {
  const t = useTranslations();
  const locale = useLocale();
  const [b, setB] = useState<Brand>(initial);
  const [state, action] = useActionState(saveBrand, undefined);
  const [lState, lAction] = useActionState(uploadLogo, undefined);
  const [rState, rAction] = useActionState(removeLogo, undefined);
  // La suggestion remplit le formulaire et l'aperçu ; rien n'est enregistré tant que le client ne clique pas sur Enregistrer
  const [ai, aiAction] = useActionState(async (prev: AiState, fd: FormData) => {
    const r = await suggestFromPrompt(prev, fd);
    if (r?.ok) setB((x) => ({ ...r.suggestion, logo_path: x.logo_path }));
    return r;
  }, undefined);
  const set = <K extends keyof Brand>(k: K, v: Brand[K]) => setB((x) => ({ ...x, [k]: v }));
  const lowContrast = HEX.test(b.primary_color) && HEX.test(b.bg_color) && contrast(b.primary_color, b.bg_color) < 1.6;
  const demo: Offer[] = offers.length ? offers : [{ kind: "month", price: "7,99 €" }, { kind: "year", price: "79 €" }];

  return (
    <div className="studio">
      <div className="stack">
        {canEdit && (
          <form action={aiAction} className="box" style={{ background: "var(--cream)" }}>
            <input type="hidden" name="locale" value={locale} />
            <h2>{t("brand.ai.title")}</h2>
            <label className="f">
              <span className="s" style={{ fontWeight: 400 }}>{t("brand.ai.hint")}</span>
              <textarea name="prompt" maxLength={600} required disabled={!aiReady} placeholder={t("brand.ai.placeholder")} />
            </label>
            {aiReady ? <div><Submit>{t("brand.ai.go")}</Submit></div> : <p className="s">{t("brand.ai.err.unavailable")}</p>}
            {ai?.ok && <p className="msg" role="status">{ai.why} {t("brand.ai.done")}</p>}
            {ai && !ai.ok && <p className="msg err" role="alert">{ai.error === "genericError" ? t("common.genericError") : t(`brand.ai.err.${ai.error}`)}</p>}
          </form>
        )}
        <form action={lAction} className="box">
          <h2>{t("brand.logo")}</h2>
          <input type="hidden" name="locale" value={locale} />
          <p className="s">{t("brand.logoHint")}</p>
          <input type="file" name="logo" accept="image/png,image/jpeg,image/webp" disabled={!canEdit} required />
          <div className="row">
            <Submit className="ghost" disabled={!canEdit}>{t("brand.upload")}</Submit>
          </div>
          <Feedback state={lState} />
        </form>
        {logo && canEdit && (
          <form action={rAction}>
            <input type="hidden" name="locale" value={locale} />
            <Submit className="ghost danger">{t("brand.removeLogo")}</Submit>
            <Feedback state={rState} />
          </form>
        )}

        <form action={action} className="box">
          <input type="hidden" name="locale" value={locale} />
          <fieldset disabled={!canEdit} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
            <h2>{t("brand.colors")}</h2>
            <div className="presets" role="group" aria-label={t("brand.presets")}>
              {PRESETS.map(([p, a, bg]) => (
                <button key={p + a + bg} type="button" className="preset" aria-label={`${p} ${a} ${bg}`} onClick={() => setB((x) => ({ ...x, primary_color: p, accent_color: a, bg_color: bg }))}>
                  <i style={{ background: bg }} /><i style={{ background: p }} /><i style={{ background: a }} />
                </button>
              ))}
            </div>
            <div className="swatches">
              {(["primary_color", "accent_color", "bg_color"] as const).map((k) => (
                <label className="swatch" key={k}>
                  {t(`brand.${k}`)}
                  <input type="color" name={k} value={b[k]} onChange={(e) => set(k, e.target.value.toUpperCase())} />
                  <span className="s">{b[k]}</span>
                </label>
              ))}
            </div>
            {lowContrast && <p className="warn">{t("brand.lowContrast")}</p>}

            <h2>{t("brand.font")}</h2>
            <div className="chips">
              {FONTS.map((f) => (
                <label className="chip" key={f}>
                  <input type="radio" name="font" value={f} checked={b.font === f} onChange={() => set("font", f)} />
                  {t(`brand.fonts.${f}`)}
                </label>
              ))}
            </div>

            <h2>{t("brand.corners")}</h2>
            <div className="chips">
              {CORNERS.map((c) => (
                <label className="chip" key={c}>
                  <input type="radio" name="corners" value={c} checked={b.corners === c} onChange={() => set("corners", c)} />
                  {t(`brand.cornerOpts.${c}`)}
                </label>
              ))}
            </div>

            <h2>{t("brand.texts")}</h2>
            <label className="f">{t("brand.headline")}<input type="text" name="headline" maxLength={80} value={b.headline ?? ""} placeholder={t("pub.title", { brand: name })} onChange={(e) => set("headline", e.target.value)} /></label>
            <label className="f">{t("brand.tagline")}<textarea name="tagline" maxLength={200} value={b.tagline ?? ""} placeholder={t("pub.lead")} onChange={(e) => set("tagline", e.target.value)} /></label>
          </fieldset>
          <Feedback state={state} />
          {canEdit ? <div><Submit>{t("common.save")}</Submit></div> : <p className="s">{t("brand.readonly")}</p>}
        </form>
      </div>

      <div className="preview stack" style={{ gap: 8 }}>
        <span className="s" aria-hidden="true">{t("brand.preview")}</span>
        <PubShell brand={b} name={name} logo={logo} preview>
          <h1>{b.headline || t("pub.title", { brand: name })}</h1>
          <p className="lead">{b.tagline || t("pub.lead")}</p>
          <div className="pub-offers">
            {demo.map((o) => (
              <div className={`pub-offer${o.kind === "year" ? " best" : ""}`} key={o.kind}>
                {o.kind === "year" && <span className="pub-badge" style={{ color: inkOn(b.accent_color) }}>{t("pub.saveBadge", { n: 17 })}</span>}
                <b>{t(`offer.${o.kind}`)}</b>
                <span><span className="pub-price">{o.price}</span> <span className="s">{t(o.kind === "month" ? "pub.perMonth" : "pub.perYear")}</span></span>
                <span className="pub-btn" aria-hidden="true">{t("pub.subscribe")}</span>
              </div>
            ))}
          </div>
          <p className="note">{t("pub.secure")}</p>
        </PubShell>
      </div>
    </div>
  );
}
