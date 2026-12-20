"use client";
import Link from "next/link";
import { useActionState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { google, login, magicLink, signup, type AuthState } from "./actions";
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

function Google() {
  const t = useTranslations("auth");
  const locale = useLocale();
  return (
    <form action={google}>
      <input type="hidden" name="locale" value={locale} />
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

export function LoginForm() {
  const t = useTranslations("auth");
  const locale = useLocale();
  const [state, action] = useActionState(login, undefined);
  const [mState, mAction] = useActionState(magicLink, undefined);
  return (
    <div className="form">
      <Google />
      <div className="or">{t("or")}</div>
      <form action={action} className="form">
        <input type="hidden" name="locale" value={locale} />
        <label className="f">{t("email")}<input type="email" name="email" maxLength={120} autoComplete="email" required /></label>
        <label className="f">{t("passwordLogin")}<input type="password" name="password" maxLength={128} autoComplete="current-password" required /></label>
        <Message state={state} />
        <Submit>{t("login")}</Submit>
      </form>
      <form action={mAction} className="row">
        <input type="hidden" name="locale" value={locale} />
        <label className="sr" htmlFor="m-email">{t("email")}</label>
        <input id="m-email" type="email" name="email" maxLength={120} autoComplete="email" placeholder={t("email")} style={{ flex: "1 1 220px" }} />
        <Submit className="ghost">{t("magic")}</Submit>
      </form>
      <Message state={mState} />
      <Link href={`/${locale}/signup`}>{t("toSignup")}</Link>
    </div>
  );
}
