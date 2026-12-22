import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { intlLocale, isLocale, type Locale } from "@/i18n/routing";
import { adminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { stripeConfigured } from "@/lib/server-env";
import { BRAND_DEFAULT, logoUrl, type Brand } from "@/lib/brand";
import { emailConfigured } from "@/lib/email";
import { stripe } from "@/lib/stripe";
import { applyNewCard } from "@/lib/reader-card";
import { currentReader, loadAccount, readerUrls, siteBySlug, stripeAccountOf, type ReaderSub } from "@/lib/reader-account";
import { cancelSubscription, changeCard, readerLogout, resumeSubscription } from "@/lib/actions/reader";
import { LangSwitch } from "@/components/LangSwitch";
import { PubShell } from "@/components/PubShell";
import { ReaderLogin } from "@/components/ReaderLogin";
import { Submit } from "@/components/Submit";

type Params = { params: Promise<{ locale: string; slug: string }> };
const NOTICES = ["cancelled", "cancelledNoMail", "resumed", "error"] as const;

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale });
  return { title: t("reader.title"), robots: { index: false }, referrer: "no-referrer" };
}

// Espace abonné, aux couleurs du client : le lecteur se connecte par code email, change sa carte, retrouve ses factures, résilie.
export default async function ReaderAccountPage({ params, searchParams }: Params & { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { locale, slug } = await params;
  if (!isLocale(locale) || !stripeConfigured()) notFound();
  const site = await siteBySlug(slug);
  if (!site) notFound();
  const q = await searchParams;
  const t = await getTranslations({ locale });
  const { data } = await adminClient().from("brand_settings").select("primary_color, accent_color, bg_color, font, corners, logo_path").eq("tenant_id", site.tenantId).maybeSingle();
  const brand = { ...BRAND_DEFAULT, ...((data as Partial<Brand> | null) ?? {}) } as Brand;
  const [reader, urls] = await Promise.all([currentReader(site.tenantId), readerUrls(site, locale)]);
  const shell = (children: React.ReactNode) => (
    <PubShell brand={brand} name={site.name} logo={logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, brand.logo_path)} aside={<LangSwitch />}>{children}</PubShell>
  );

  if (!reader) {
    return shell(
      <>
        <h1>{t("reader.title")}</h1>
        <p className="lead">{t("reader.loginLead")}</p>
        {emailConfigured() ? <ReaderLogin slug={slug} /> : <p className="msg">{t("pw.unavailable")}</p>}
      </>,
    );
  }

  // Retour de Stripe après la saisie d'une carte
  let notice: string | null = NOTICES.find((n) => n === q.n) ?? null;
  if (typeof q.card === "string" && /^cs_[A-Za-z0-9_]{10,200}$/.test(q.card)) {
    try {
      const account = await stripeAccountOf(site.tenantId);
      const session = account ? await stripe().checkout.sessions.retrieve(q.card, {}, { stripeAccount: account }) : null;
      if (account && session && (await applyNewCard(account, site.tenantId, session))) notice = "cardSaved";
    } catch (e) {
      console.error("reader card: apply failed", e instanceof Error ? e.name : "unknown");
      notice = "error";
    }
  }

  let loaded: Awaited<ReturnType<typeof loadAccount>> | null = null;
  try {
    loaded = await loadAccount(site, reader);
  } catch (e) {
    console.error("reader account: stripe read failed", e instanceof Error ? e.name : "unknown");
  }
  const day = (s: number) => new Intl.DateTimeFormat(intlLocale[locale], { dateStyle: "long", timeZone: "Europe/Paris" }).format(new Date(s * 1000));
  const money = (cents: number, currency: string) => new Intl.NumberFormat(intlLocale[locale], { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
  const hidden = (sub?: string) => (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="slug" value={slug} />
      {sub && <input type="hidden" name="sub" value={sub} />}
    </>
  );
  const plan = (s: ReaderSub) => [s.interval ? t(`offer.${s.interval}`) : null, s.amountCents !== null ? `${money(s.amountCents, s.currency)}${s.interval ? ` ${t(s.interval === "month" ? "pub.perMonth" : "pub.perYear")}` : ""}` : null].filter(Boolean).join(" · ");

  // Étape 2 de la résiliation : récapitulatif, puis un seul bouton
  const leaving = loaded?.subs.find((s) => s.id === q.cancel && (s.state === "active" || s.state === "late" || s.state === "paused"));
  if (leaving) {
    return shell(
      <>
        <h1>{t("reader.cancelTitle")}</h1>
        <div className="pub-card pub-narrow">
          <dl className="pub-dl">
            <dt>{t("reader.subscription")}</dt><dd>{site.name}{plan(leaving) && ` · ${plan(leaving)}`}</dd>
            <dt>{t("reader.email")}</dt><dd>{reader.email}</dd>
            <dt>{t("reader.endDate")}</dt><dd>{leaving.until && !leaving.unpaid ? day(leaving.until) : t("reader.endNow")}</dd>
          </dl>
          <p>{t(leaving.unpaid ? "reader.cancelNow" : "reader.cancelKeep")}</p>
          <form action={cancelSubscription}>
            {hidden(leaving.id)}
            <Submit className="pub-btn">{t("reader.cancelConfirm")}</Submit>
          </form>
          <a className="pub-link" href={urls.account}>{t("reader.cancelBack")}</a>
        </div>
      </>,
    );
  }

  return shell(
    <>
      <h1>{t("reader.title")}</h1>
      <div className="pub-bar">
        <span className="s">{t("reader.loggedAs", { email: reader.email })}</span>
        <form action={readerLogout}>{hidden()}<Submit className="pub-link">{t("pw.logout")}</Submit></form>
      </div>
      {notice && <p className="msg" role={notice === "error" ? "alert" : "status"}>{t(`reader.notice.${notice}`)}</p>}
      {!loaded ? (
        <p className="msg" role="alert">{t("reader.loadError")}</p>
      ) : loaded.subs.length === 0 ? (
        <div className="pub-card">
          <strong>{t(`reader.manual.${reader.status}`)}</strong>
          <p>{t("reader.manualHelp", { brand: site.name })}</p>
        </div>
      ) : (
        loaded.subs.map((s) => <SubCard key={s.id} s={s} locale={locale} home={urls.home} plan={plan(s)} day={day} hidden={hidden(s.id)} />)
      )}
      {loaded && loaded.invoices.length > 0 && (
        <section className="pub-card">
          <h2>{t("reader.invoices")}</h2>
          <ul className="pub-rows">
            {loaded.invoices.map((i) => {
              const url = i.paid ? i.pdf : i.payUrl;
              return (
                <li key={i.id}>
                  <span>{day(i.date)}</span>
                  <span>{money(i.amountCents, i.currency)}</span>
                  <span className={i.paid ? "s" : "pub-badge"}>{t(i.paid ? "reader.paid" : "reader.due")}</span>
                  {url && (
                    <a className="pub-link" href={url} target="_blank" rel="noopener noreferrer" aria-label={`${t(i.paid ? "reader.download" : "reader.pay")}, ${day(i.date)}`}>
                      {t(i.paid ? "reader.download" : "reader.pay")}
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>,
  );
}

async function SubCard({ s, locale, home, plan, day, hidden }: { s: ReaderSub; locale: Locale; home: string; plan: string; day: (s: number) => string; hidden: React.ReactNode }) {
  const t = await getTranslations({ locale });
  const date = s.until ? day(s.until) : "";
  return (
    <section className="pub-card">
      <h2>{t("reader.subscription")}{plan && ` · ${plan}`}</h2>
      <p>{s.state === "late" || s.state === "paused" || !date ? t(`reader.stateNoDate.${s.state}`) : t(`reader.state.${s.state}`, { date })}</p>
      {s.state === "ended" ? (
        <a className="pub-btn pub-auto" href={home}>{t("mail.ended.cta")}</a>
      ) : (
        <>
          <p className="s">
            {s.card
              ? t("reader.card", { brand: s.card.brand.charAt(0).toUpperCase() + s.card.brand.slice(1), last4: s.card.last4, exp: `${String(s.card.month).padStart(2, "0")}/${s.card.year}` })
              : t("reader.cardUnknown")}
          </p>
          <div className="pub-bar">
            {s.state === "ending" ? (
              s.resumable && <form action={resumeSubscription}>{hidden}<Submit className="pub-btn pub-auto">{t("reader.resume")}</Submit></form>
            ) : (
              <>
                <form action={changeCard}>{hidden}<Submit className="pub-btn pub-auto">{t("reader.changeCard")}</Submit></form>
                <a className="pub-link" href={`?cancel=${encodeURIComponent(s.id)}`}>{t("reader.cancel")}</a>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
