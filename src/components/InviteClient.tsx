"use client";
import { useActionState, useState } from "react";
import { inviteClient } from "@/lib/actions/editor";
import { Submit } from "@/components/Submit";

export function InviteClient({ locale }: { locale: string }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(inviteClient, undefined);
  return (
    <>
      <div className="row between">
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>Tes clients</h1>
        <button className="btn" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Inviter un client</button>
      </div>
      {open && (
        <form action={action} className="box" style={{ background: "var(--cream)" }}>
          <input type="hidden" name="locale" value={locale} />
          <div className="row" style={{ alignItems: "flex-end" }}>
            <label className="f" style={{ flex: "1 1 220px" }}>Nom du média<input type="text" name="name" minLength={2} maxLength={60} required /></label>
            <label className="f" style={{ flex: "1 1 260px" }}>E-mail du responsable<input type="email" name="email" maxLength={120} required /></label>
            <Submit>Inviter</Submit>
          </div>
          <span className="note">Il reçoit un lien, crée son compte avec cette adresse et règle tout lui-même.</span>
          {state?.error && <p className="msg err" role="alert">{state.error}</p>}
          {state?.sent && <p className="msg" role="status">Invitation envoyée à {state.email}.</p>}
          {state?.link && (
            <div className="msg" role="status">
              L&apos;e-mail n&apos;est pas parti. Envoie toi-même ce lien à {state.email} :
              <code className="link">{state.link}</code>
            </div>
          )}
        </form>
      )}
    </>
  );
}
