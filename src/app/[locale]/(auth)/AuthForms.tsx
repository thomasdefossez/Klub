"use client";
import Link from "next/link";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { forgotPassword, google, login, magicLink, resetPassword, signup, type AuthState } from "./actions";
import { Submit } from "@/components/Submit";

function Message({ state }: { state: AuthState }) {
  const t = useTranslations("auth");
  const tc = useTranslations("common");
  if (!state) return null;
  if (state.ok) return <p className="msg" role="status">{t("checkEmail")}</p>;
  const key = state.error;
  const text = key === "genericError" ? tc("genericError") : key ? t(key) : "";
  return text ? <p className="msg err" role="alert">{text}</p> : null;
}

/** `next` : où aller une fois connecté, si ce n’est pas le tableau de bord. */
function Google({ next }: { next?: string }) {
  const t = useTranslations("auth");
  const locale = useLocale();
  return (
    <form action={google}>
      <input type="hidden" name="locale" value={locale} />
      {next && <input type="hidden" name="next" value={next} />}
      <Submit className="sso">{t("google")}</Submit>
    </form>
  );
}

export function SignupForm() {
  const t = useTranslations("auth");
  const locale = useLocale();
  const [state, action] = useActionState(signup, undefined);
  const bad = (f: string) => state?.fields?.includes(f) || undefined;
  if (state?.ok) return <Message state={state} />;
  return (
    <div className="form">
      <Google />
      <div className="or">{t("or")}</div>
      <form action={action} className="form" noValidate>
        <input type="hidden" name="locale" value={locale} />
        <label className="f">{t("firstName")}<input type="text" name="firstName" maxLength={40} autoComplete="given-name" required aria-invalid={bad("firstName")} /></label>
        <label className="f">{t("email")}<input type="email" name="email" maxLength={120} autoComplete="email" required aria-invalid={bad("email")} /></label>
        <label className="f">{t("password")}<input type="password" name="password" minLength={12} maxLength={128} autoComplete="new-password" required aria-invalid={bad("password")} /></label>
        <label className="chk"><input type="checkbox" name="terms" required aria-invalid={bad("terms")} /><span>{t("terms")}</span></label>
        <Message state={state} />
        <Submit>{t("create")}</Submit>
      </form>
      <Link href={`/${locale}/login`}>{t("toLogin")}</Link>
    </div>
  );
}

export function LoginForm({ next }: { next?: string }) {
  const t = useTranslations("auth");
  const locale = useLocale();
  const [state, action] = useActionState(login, undefined);
  const [mState, mAction] = useActionState(magicLink, undefined);
  return (
    <div className="form">
      <Google next={next} />
      <div className="or">{t("or")}</div>
      <form action={action} className="form">
        <input type="hidden" name="locale" value={locale} />
        {next && <input type="hidden" name="next" value={next} />}
        <label className="f">{t("email")}<input type="email" name="email" maxLength={120} autoComplete="email" required /></label>
        <label className="f">{t("passwordLogin")}<input type="password" name="password" maxLength={128} autoComplete="current-password" required /></label>
        <Message state={state} />
        <Submit>{t("login")}</Submit>
        <Link href={`/${locale}/forgot`}>{t("forgotLink")}</Link>
      </form>
      <form action={mAction} className="row">
        <input type="hidden" name="locale" value={locale} />
        {next && <input type="hidden" name="next" value={next} />}
        <label className="sr" htmlFor="m-email">{t("email")}</label>
        <input id="m-email" type="email" name="email" maxLength={120} autoComplete="email" placeholder={t("email")} style={{ flex: "1 1 220px" }} />
        <Submit className="ghost">{t("magic")}</Submit>
      </form>
      <Message state={mState} />
      <Link href={`/${locale}/signup`}>{t("toSignup")}</Link>
    </div>
  );
}

export function ForgotForm({ expired }: { expired?: boolean }) {
  const t = useTranslations("auth");
  const locale = useLocale();
  const [state, action] = useActionState(forgotPassword, undefined);
  if (state?.ok) return <Message state={state} />;
  return (
    <div className="form">
      {expired && <p className="msg err" role="alert">{t("expired")}</p>}
      <form action={action} className="form" noValidate>
        <input type="hidden" name="locale" value={locale} />
        <label className="f">{t("email")}<input type="email" name="email" maxLength={120} autoComplete="email" required aria-invalid={state?.fields?.includes("email") || undefined} /></label>
        <Message state={state} />
        <Submit>{t("forgotSend")}</Submit>
      </form>
      <Link href={`/${locale}/login`}>{t("backToLogin")}</Link>
    </div>
  );
}

export function ResetForm() {
  const t = useTranslations("auth");
  const locale = useLocale();
  const [state, action] = useActionState(resetPassword, undefined);
  const bad = (f: string) => state?.fields?.includes(f) || undefined;
  return (
    <form action={action} className="form" noValidate>
      <input type="hidden" name="locale" value={locale} />
      <label className="f">{t("newPassword")}<input type="password" name="password" minLength={12} maxLength={128} autoComplete="new-password" required aria-invalid={bad("password")} /></label>
      <label className="f">{t("confirmPassword")}<input type="password" name="confirm" minLength={12} maxLength={128} autoComplete="new-password" required aria-invalid={bad("confirm")} /></label>
      <Message state={state} />
      {state?.error === "expired" && <Link href={`/${locale}/forgot`}>{t("forgotAgain")}</Link>}
      <Submit>{t("resetSave")}</Submit>
    </form>
  );
}
