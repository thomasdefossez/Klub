"use client";
import { useActionState, useSyncExternalStore } from "react";
import { localeFullNames, locales } from "@/i18n/routing";
import { createDemo, updateDemo } from "@/lib/actions/demos";
import { CopyLink } from "@/components/CopyLink";
import { Submit } from "@/components/Submit";

export function NewDemo({ locale }: { locale: string }) {
  const [state, action, pending] = useActionState(createDemo, undefined);
  return (
    <form action={action} className="box">
      <input type="hidden" name="locale" value={locale} />
      <div className="pv-form">
        <label className="f">Site du prospect, ou un de ses articles
          <input key={state?.site} type="text" name="site" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={1000} required placeholder="www.lemedia.fr" defaultValue={state?.site} />
        </label>
        <label className="f" style={{ flex: "0 1 170px" }}>Langue
          <select name="lang" defaultValue="fr">{locales.map((l) => <option key={l} value={l}>{localeFullNames[l]}</option>)}</select>
        </label>
        <Submit>{pending ? "Klubo lit le site…" : "Préparer la démo"}</Submit>
      </div>
      {state?.error && !pending && <p className="msg err" role="alert">{state.error}</p>}
    </form>
  );
}

type Style = { id: string; name: string; primary: string; accent: string; logo: boolean; hasLogo: boolean };
export function DemoStyle({ locale, demo }: { locale: string; demo: Style }) {
  const [state, action, pending] = useActionState(updateDemo, undefined);
  return (
    <form action={action} className="box">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={demo.id} />
      <h2>À ses couleurs</h2>
      <label className="f">Nom du média<input type="text" name="name" minLength={2} maxLength={60} required defaultValue={demo.name} /></label>
      <div className="swatches" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <label className="swatch">Fond<input type="color" name="primary" defaultValue={demo.primary.toLowerCase()} /></label>
        <label className="swatch">Bouton<input type="color" name="accent" defaultValue={demo.accent.toLowerCase()} /></label>
      </div>
      {demo.hasLogo && <label className="chk"><input type="checkbox" name="logo" defaultChecked={demo.logo} />Montrer l&apos;icône de son site</label>}
      <Submit>Enregistrer</Submit>
      <div role="status">
        {state?.ok && !pending && <p className="msg">Démo mise à jour.</p>}
        {state?.error && !pending && <p className="msg err">{state.error}</p>}
      </div>
    </form>
  );
}

const never = () => () => {};
/** Copier, et « Partager » là où l'appareil sait le faire (WhatsApp, e-mail, messages…). */
export function ShareDemo({ url, title }: { url: string; title: string }) {
  const canShare = useSyncExternalStore(never, () => typeof navigator.share === "function", () => false);
  return (
    <div className="row">
      {canShare && <button type="button" className="btn" onClick={() => { navigator.share({ title, url }).catch(() => {}); }}>Partager</button>}
      <CopyLink url={url} label="Copier le lien" done="Copié ✓" />
    </div>
  );
}
