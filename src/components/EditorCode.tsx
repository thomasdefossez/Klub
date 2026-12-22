"use client";
import { useActionState } from "react";
import { enrollFactor, verifyCode } from "@/lib/actions/editor-mfa";
import { Submit } from "@/components/Submit";

export function EditorCode({ locale, enrolled }: { locale: string; enrolled: boolean }) {
  const [enroll, start] = useActionState(enrollFactor, undefined);
  const [state, verify] = useActionState(verifyCode, undefined);
  const ready = enrolled || !!enroll?.qr;
  return (
    <>
      <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{enrolled ? "Ton code de connexion" : "Protège ton espace éditeur"}</h1>
      <p className="lead">{enrolled ? "Ouvre ton application d'authentification et saisis le code Klubo." : "Cet espace donne accès à tous tes clients. En plus de ton mot de passe, il demande un code affiché sur ton téléphone."}</p>
      {!ready && (
        <form action={start} className="form">
          <input type="hidden" name="locale" value={locale} />
          <p className="hint">Il te faut une application d&apos;authentification, par exemple Google Authenticator, 1Password ou Mots de passe sur iPhone.</p>
          <div><Submit>Activer</Submit></div>
          {enroll?.error && <p className="msg err" role="alert">{enroll.error}</p>}
        </form>
      )}
      {!enrolled && enroll?.qr && (
        <div className="box" style={{ alignItems: "center" }}>
          <b>Scanne ce QR code avec ton application</b>
          {/* eslint-disable-next-line @next/next/no-img-element -- image data: générée par Supabase */}
          <img src={enroll.qr} alt="QR code à scanner" width={200} height={200} />
          <span className="note">Ou saisis cette clé à la main :</span>
          <span className="key">{enroll.secret}</span>
        </div>
      )}
      {ready && (
        <form action={verify} className="form">
          <input type="hidden" name="locale" value={locale} />
          <label className="f">Code à 6 chiffres<input type="text" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required /></label>
          <div><Submit>Valider</Submit></div>
          {state?.error && <p className="msg err" role="alert">{state.error}</p>}
        </form>
      )}
    </>
  );
}
