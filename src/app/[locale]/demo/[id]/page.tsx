import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { publicDemo } from "@/lib/demos";
import { getPricing } from "@/lib/pricing-server";
import { DemoFrame } from "@/components/DemoFrame";
import { LangSwitch } from "@/components/LangSwitch";
import { Logo } from "@/components/Logo";
import { SiteFooter } from "@/components/SiteFooter";
import { SitePage } from "@/components/SitePage";

type Props = { params: Promise<{ locale: string; id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, id } = await params;
  if (!isLocale(locale)) return {};
  const [t, demo] = await Promise.all([getTranslations({ locale, namespace: "demo" }), publicDemo(id)]);
  return { title: demo ? t("meta", { name: demo.name }) : t("goneTitle"), robots: { index: false, follow: false, noarchive: true }, referrer: "no-referrer" };
}

// Démo d'un prospect : son article, avec un paywall à ses couleurs. Ouverte par le lien seul, sans compte.
export default async function DemoPage({ params }: Props) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  const [t, demo] = await Promise.all([getTranslations({ locale }), publicDemo(id)]);
  if (!demo) {
    return (
      <SitePage locale={locale} title={t("demo.goneTitle")} lead={t("demo.goneLead")}>
        <div><Link className="btn" href={`/${locale}`}>{t("demo.discover")}</Link></div>
      </SitePage>
    );
  }
  const [f, pricing] = await Promise.all([getFormatter({ locale }), getPricing()]);
  const host = new URL(demo.page_url).hostname.replace(/^www\./, "");
  const date = f.dateTime(new Date(demo.expires_at), { dateStyle: "long", timeZone: "Europe/Paris" });
  return (
    <div className="wrap site">
      <header className="top">
        <Logo href={`/${locale}`} />
        <LangSwitch />
      </header>
      <main className="stack">
        <span className="kick">{t("demo.kicker", { name: demo.name })}</span>
        <h1 style={{ overflowWrap: "anywhere" }}>{t("demo.title", { name: demo.name })}</h1>
        <p className="lead">{t("demo.lead")}</p>
        <DemoFrame id={demo.id} lang={locale} failed={t("demo.failed")} version={`${demo.primary_color}${demo.accent_color}${demo.show_logo}${demo.name}`} />
        <p className="note" style={{ margin: 0 }}>{t("demo.note", { host, date })}</p>
        <section className="box" style={{ background: "var(--cream)" }}>
          <h2>{t("demo.next")}</h2>
          <ol className="steps" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(230px,1fr))", gap: "12px 40px" }}>
            <li>{t("demo.step1")}</li>
            <li>{t("demo.step2")}</li>
            <li>{t("demo.step3")}</li>
          </ol>
          <div className="row">
            <Link className="btn" href={`/${locale}/signup`}>{t("hook.cta")}</Link>
            <span>{t("demo.free", { free: f.number(pricing.free) })}</span>
          </div>
        </section>
      </main>
      <SiteFooter locale={locale} />
    </div>
  );
}
