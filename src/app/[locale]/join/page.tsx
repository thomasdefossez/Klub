import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { getUser } from "@/lib/dal";
import { acceptInvite } from "@/lib/actions/team";
import { LangSwitch } from "@/components/LangSwitch";
import { Logo } from "@/components/Logo";

export default async function Join({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ token?: string; error?: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { token, error } = await searchParams;
  const t = await getTranslations({ locale });
  const user = await getUser();
  return (
    <div className="wrap">
      <header className="top"><Logo href={`/${locale}`} /><LangSwitch /></header>
      <main className="stack" style={{ marginTop: 36, maxWidth: 560 }}>
        <h1>{t("join.title")}</h1>
        {error ? <p className="msg err" role="alert">{t("join.invalid")}</p> : <p className="lead">{t("join.lead")}</p>}
        {user && typeof token === "string" ? (
          <form action={acceptInvite}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="token" value={token.slice(0, 100)} />
            <button className="btn" type="submit">{t("join.accept")}</button>
          </form>
        ) : !user ? (
          <div className="row"><Link className="btn" href={`/${locale}/login`}>{t("auth.login")}</Link><Link className="ghost" href={`/${locale}/signup`}>{t("auth.toSignup")}</Link></div>
        ) : null}
      </main>
    </div>
  );
}
