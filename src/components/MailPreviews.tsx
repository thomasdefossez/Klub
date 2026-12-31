"use client";
import { useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { sendTestMail } from "@/lib/actions/mail-test";
import type { MailPreview } from "@/lib/mail-kinds";
import { Submit } from "@/components/Submit";

type Props = { mails: MailPreview[]; from: string; to: string; canSend: boolean; ready: boolean; remindersOn: boolean };

/** Les e-mails que reçoivent les abonnés, tels qu'ils partent, et l'envoi d'un exemple à soi-même. */
export function MailPreviews({ mails, from, to, canSend, ready, remindersOn }: Props) {
  const t = useTranslations("mails");
  const locale = useLocale();
  const [kind, setKind] = useState(mails[0].kind);
  const [height, setHeight] = useState(480);
  const [state, action] = useActionState(sendTestMail, undefined);
  const mail = mails.find((m) => m.kind === kind) ?? mails[0];
  // Hauteur du contenu : l'e-mail s'affiche en entier, sans barre de défilement
  const fit = (f: HTMLIFrameElement) => {
    const h = f.contentDocument?.body?.firstElementChild?.getBoundingClientRect().height;
    if (h) setHeight(Math.ceil(h));
  };

  return (
    <section className="stack" aria-labelledby="mails-title" id="mails" style={{ gap: 14 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h2 id="mails-title">{t("title")}</h2>
        <p className="s" style={{ margin: 0 }}>{t("lead")}</p>
      </div>
      <div className="cols">
        <div className="side">
          <div className="box">
            {/* Choix hors du formulaire : après un envoi, React remet les champs du formulaire à leur valeur de départ */}
            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="sr">{t("title")}</legend>
              <div className="chips">
                {mails.map((m) => (
                  <label className="chip" key={m.kind}>
                    <input type="radio" name="shown" value={m.kind} checked={m.kind === kind} onChange={() => setKind(m.kind)} />
                    {t(`kind.${m.kind}`)}
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="s">{t(`when.${kind}`)}</p>
            {kind.startsWith("reminder") && !remindersOn && <p className="msg">{t("remindersOff")}</p>}
            {!canSend ? <p className="note">{t("err.forbidden")}</p> : !ready ? <p className="note">{t("err.unavailable")}</p> : (
              <form action={action} className="stack" style={{ gap: 14 }}>
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="kind" value={kind} />
                <Submit className="btn">{t("send")}</Submit>
                <p className="note" style={{ overflowWrap: "anywhere" }}>{t("sendTo", { email: to })}</p>
              </form>
            )}
            {state && "sent" in state && <p className="msg" role="status" style={{ overflowWrap: "anywhere" }}>{t("sent", { mail: t(`kind.${state.sent}`), email: state.to })}</p>}
            {state && "error" in state && <p className="msg err" role="alert">{t(`err.${state.error}`)}</p>}
          </div>
        </div>
        <div className="main">
          <div className="mail-shown">
            <div className="mail-head">
              <b>{from}</b>
              <span>{mail.subject}</span>
            </div>
            {/* Aucun script (sandbox) ; même origine pour lire la hauteur */}
            <iframe key={mail.html} title={t("frame", { mail: t(`kind.${kind}`) })} srcDoc={mail.html} sandbox="allow-same-origin" style={{ height }} onLoad={(e) => fit(e.currentTarget)} ref={(f) => {
              if (!f) return;
              const o = new ResizeObserver(() => fit(f)); // le texte se replie quand la largeur change
              o.observe(f);
              return () => o.disconnect();
            }} />
          </div>
        </div>
      </div>
    </section>
  );
}
