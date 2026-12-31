"use client";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { readerLogin, type LoginState } from "@/lib/actions/reader";
import { Submit } from "@/components/Submit";

const ERR = { invalidEmail: "reader.invalidEmail", tooMany: "pw.tooMany", unavailable: "pw.unavailable", badCode: "pw.badCode" } as const;

/** `login` : une autre connexion par code que celle de l'espace abonné (page du pass commun). `slug` lui est transmis tel quel. */
export function ReaderLogin({ slug, login = readerLogin }: { slug: string; login?: (state: LoginState, fd: FormData) => Promise<LoginState> }) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, action] = useActionState<LoginState, FormData>(login, { step: "email" });
  const code = state.step === "code";
  return (
    <div className="pub-card pub-narrow">
      {code && <p role="status">{t("pw.codeSent", { email: state.email ?? "" })}</p>}
      <form action={action} className="stack" key={state.step}>
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="step" value={state.step} />
        {code ? (
          <>
            <input type="hidden" name="email" value={state.email} />
            <label className="f">
              {t("pw.code")}
              <input type="text" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus />
            </label>
          </>
        ) : (
          <label className="f">
            {t("pw.email")}
            <input type="email" name="email" autoComplete="email" maxLength={120} defaultValue={state.email} required />
          </label>
        )}
        {state.error && <p className="msg err" role="alert">{t(ERR[state.error])}</p>}
        <Submit className="pub-btn">{t(code ? "pw.verify" : "pw.sendCode")}</Submit>
      </form>
      {code && (
        <form action={action}>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="step" value="restart" />
          <input type="hidden" name="email" value={state.email} />
          <Submit className="pub-link">{t("pw.otherEmail")}</Submit>
        </form>
      )}
    </div>
  );
}
