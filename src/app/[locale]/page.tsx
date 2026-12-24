import { Fragment, type CSSProperties } from "react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { tiers } from "@/lib/pricing";
import { getPricing } from "@/lib/pricing-server";
import { LaunchDemo } from "@/components/LaunchDemo";
import { Simulator } from "@/components/Simulator";
import { LangSwitch } from "@/components/LangSwitch";
import { Logo } from "@/components/Logo";
import { SiteFooter } from "@/components/SiteFooter";

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = await getTranslations({ locale, namespace: "hook" });
  const f = await getFormatter({ locale });
  const pricing = await getPricing();
  // « 10 minutes » est surligné ; si le titre est réécrit sans durée, il s'affiche simplement sans surlignage.
  const words = t("title").split(/(\d+\s+\p{L}+[.!]?)|\s+/u).filter(Boolean);
  return (
    <div className="wrap home">
      <header className="top">
        <Logo href={`/${locale}`} />
        <LangSwitch />
      </header>
      <main>
        <section className="hero">
          <div className="stack">
            <span className="kick">{t("kicker")}</span>
            <h1>
              {words.map((w, i) => (
                <Fragment key={i}>
                  <span className="w" style={{ "--i": i } as CSSProperties}>{/^\d/.test(w) ? <span className="hl">{w}</span> : w}</span>{" "}
                </Fragment>
              ))}
            </h1>
            <p className="lead">{t("lead", { free: f.number(pricing.free) })}</p>
            <div className="row">
              {[t("perk1"), t("perk2"), t("perk3")].map((p, i) => <span key={p} className="tag perk" style={{ "--i": i } as CSSProperties}>{p}</span>)}
            </div>
            <div className="row rise">
              <Link className="btn" href={`/${locale}/signup`}>{t("cta")}</Link>
              <Link className="ghost" href={`/${locale}/login`}>{t("login")}</Link>
            </div>
          </div>
          <LaunchDemo />
        </section>
        <section className="hero price-sec">
          <div className="stack">
            <h2>{t("priceTitle")}</h2>
            <p className="lead">{t("priceLead")}</p>
          </div>
          <Simulator free={pricing.free} tiers={tiers(pricing)} />
        </section>
      </main>
      <SiteFooter locale={locale} />
    </div>
  );
}
