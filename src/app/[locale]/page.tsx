import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { FREE_SUBSCRIBERS, TIERS } from "@/lib/pricing";
import { Simulator } from "@/components/Simulator";
import { LangSwitch } from "@/components/LangSwitch";
import { Logo } from "@/components/Logo";

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = await getTranslations({ locale, namespace: "hook" });
  const f = await getFormatter({ locale });
  return (
    <div className="wrap">
      <header className="top">
        <Logo href={`/${locale}`} />
        <LangSwitch />
      </header>
      <main className="hero">
        <div className="stack" style={{ justifyContent: "center" }}>
          <span className="kick">{t("kicker")}</span>
          <h1 style={{ fontSize: "clamp(34px,4.6vw,52px)" }}>{t("title")}</h1>
          <p className="lead">{t("lead", { free: f.number(FREE_SUBSCRIBERS) })}</p>
          <div className="row">
            {[t("perk1"), t("perk2"), t("perk3")].map((p) => <span key={p} className="tag" style={{ fontSize: 14, padding: "6px 12px" }}>{p}</span>)}
          </div>
          <div className="row">
            <Link className="btn" href={`/${locale}/signup`}>{t("cta")}</Link>
            <Link className="ghost" href={`/${locale}/login`}>{t("login")}</Link>
          </div>
        </div>
        <Simulator free={FREE_SUBSCRIBERS} tiers={TIERS} />
      </main>
    </div>
  );
}
