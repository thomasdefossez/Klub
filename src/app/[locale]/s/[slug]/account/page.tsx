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
import { methodResult } from "@/lib/mollie-billing";
import { uuidSchema } from "@/lib/validation";
import { nextOffer, previewYearly, type NextOffer } from "@/lib/reader-plan";
import { cancelSubscription, changeCard, keepPlan, readerLogout, resumeSubscription, switchPlan } from "@/lib/actions/reader";
import { assistantConfig, currentConversation } from "@/lib/assistant";
import { hasOption } from "@/lib/options";
import { PER } from "@/lib/offers";
import { LangSwitch } from "@/components/LangSwitch";
import { ReaderAssistant } from "@/components/ReaderAssistant";
import { PubShell } from "@/components/PubShell";
import { ReaderPrint } from "@/components/ReaderPrint";
import { ReaderLogin } from "@/components/ReaderLogin";
import { Submit } from "@/components/Submit";

export const maxDuration = 60; // réponse de l’assistant IA comprise

type Params = { params: Promise<{ locale: string; slug: string }> };
const NOTICES = ["cancelled", "cancelledNoMail", "resumed", "switchedYear", "switchedMonth", "switchPlanned", "cardWaiting", "review", "addressSaved", "pauseSaved", "pauseEnded", "reported", "error"] as const;

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = await getTranslations({ locale });
  // « same-origin » : l’adresse ne sort pas du site, mais les formulaires envoyés avant le chargement du JavaScript gardent leur en-tête Origin (exigé par Next).
  return { title: t("reader.title"), robots: { index: false }, referrer: "same-origin" };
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

  // Retour de Mollie, même usage
  const charge = uuidSchema.safeParse(q.method);
  if (charge.success) {
    try {
      notice = await methodResult(site.tenantId, reader.id, charge.data);
    } catch (e) {
      console.error("reader method: result failed", e instanceof Error ? e.message : "unknown");
      notice = "cardWaiting"; // le webhook prendra le relais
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
  const names = await offerNames(site.tenantId);
  const plan = (s: ReaderSub) => [names.get(s.offerId ?? "") ?? (s.interval ? t(`offer.${s.interval}`) : null), s.amountCents !== null ? `${money(s.amountCents, s.currency)}${s.interval ? ` ${t(PER[s.interval])}` : ""}` : null].filter(Boolean).join(" · ");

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

  // Récapitulatif du changement de formule : montant exact et date, puis un seul bouton
  const offers = new Map(await Promise.all((loaded?.subs ?? []).map(async (s) => [s.id, await nextOffer(site, s)] as const)));
  const moving = loaded?.subs.find((s) => s.id === q.switch);
  const offer = moving && offers.get(moving.id);
  if (loaded && moving && offer) {
    const later = offer.kind === "month" || moving.provider === "mollie"; // à la prochaine échéance, sinon tout de suite
    const recap = await switchRecap(loaded.account, moving, offer);
    if (recap) {
      const price = `${money(offer.price_cents, "eur")} ${t(PER[offer.kind])}`;
      const amount = money(recap.amountCents, "eur");
      return shell(
        <>
          <h1>{t(`reader.switch.${offer.kind}`)}</h1>
          {notice === "review" && <p className="msg" role="alert">{t("reader.notice.review")}</p>}
          <div className="pub-card pub-narrow">
            <dl className="pub-dl">
              <dt>{t("reader.switch.from")}</dt><dd>{plan(moving)}</dd>
              <dt>{t("reader.switch.to")}</dt><dd>{offer.name ?? t(`offer.${offer.kind}`)} · {price}</dd>
              <dt>{t(later ? "reader.switch.date" : "reader.switch.today")}</dt><dd>{later ? day(moving.until!) : amount}</dd>
              <dt>{t("reader.switch.next")}</dt><dd>{money(offer.price_cents, "eur")} · {day(recap.next)}</dd>
            </dl>
            <p>{t(later && offer.kind === "year" ? "reader.switch.yearLaterHelp" : `reader.switch.${offer.kind}Help`)}</p>
            <form action={switchPlan}>
              {hidden(moving.id)}
              <input type="hidden" name="offer" value={offer.id} />
              <input type="hidden" name="at" value={recap.at} />
              <input type="hidden" name="amount" value={recap.amountCents} />
              <Submit className="pub-btn">{offer.kind === "month" ? t("reader.switch.monthConfirm") : later ? t("reader.switch.yearLaterConfirm") : t("reader.switch.yearConfirm", { amount })}</Submit>
            </form>
            <a className="pub-link" href={urls.account}>{t("reader.switch.back")}</a>
          </div>
        </>,
      );
    }
    notice = "error";
  }

  const assistant = await assistantConfig(site.tenantId);
  const [talk, tickets] = assistant ? await Promise.all([currentConversation(site.tenantId, reader.id), hasOption(site.tenantId, "tickets")]) : [null, false];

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
        loaded.subs.map((s) => <SubCard key={s.id} s={s} locale={locale} home={urls.home} plan={plan(s)} day={day} hidden={hidden(s.id)} offer={offers.get(s.id) ?? null} planned={s.plannedCents === null ? null : money(s.plannedCents, s.currency)} />)
      )}
      <ReaderPrint site={site} reader={reader} locale={locale} />
      {talk && (assistant?.room || talk.messages.length > 0) && <ReaderAssistant slug={slug} brand={site.name} home={urls.home} canContact={emailConfigured()} tickets={tickets} initial={talk} />}
      {loaded && loaded.invoices.length > 0 && (
        <section className="pub-card">
          <h2>{t(loaded.subs.some((s) => s.provider === "stripe") ? "reader.invoices" : "reader.payments")}</h2>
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

/** Noms choisis par le média, retirés de la vente compris. Sans nom : « Mensuel », « Annuel »… */
async function offerNames(tenantId: string) {
  const { data } = await adminClient().from("offers").select("id, name").eq("tenant_id", tenantId).not("name", "is", null);
  return new Map(((data ?? []) as { id: string; name: string }[]).map((o) => [o.id, o.name]));
}

/** Montant dû et prochain paiement. `null` si Stripe ne répond pas. */
async function switchRecap(account: string | null, sub: ReaderSub, offer: NextOffer) {
  const now = new Date();
  const at = Math.floor(now.getTime() / 1000);
  if (offer.kind === "month" || sub.provider === "mollie") return sub.until ? { at, amountCents: offer.price_cents, next: sub.until } : null;
  if (!account) return null;
  try {
    const { amountCents } = await previewYearly(account, sub, offer, at);
    return { at, amountCents, next: Math.floor(now.setUTCFullYear(now.getUTCFullYear() + 1) / 1000) };
  } catch (e) {
    console.error("reader switch: preview failed", e instanceof Error ? e.name : "unknown");
    return null;
  }
}

type SubCardProps = { s: ReaderSub; locale: Locale; home: string; plan: string; day: (s: number) => string; hidden: React.ReactNode; offer: NextOffer | null; planned: string | null };

async function SubCard({ s, locale, home, plan, day, hidden, offer, planned }: SubCardProps) {
  const t = await getTranslations({ locale });
  const date = s.until ? day(s.until) : "";
  return (
    <section className="pub-card">
      <h2>{t("reader.subscription")}{plan && ` · ${plan}`}</h2>
      {planned && date && <p>{t(s.plannedTo === "year" ? "reader.switch.plannedYear" : "reader.switch.planned", { date, price: planned })}</p>}
      {s.awaiting && <p>{t("reader.switch.awaiting")}</p>}
      <p>{s.state === "late" && s.provider === "mollie" ? t("reader.lateMollie") : s.state === "late" || s.state === "paused" || !date ? t(`reader.stateNoDate.${s.state}`) : t(`reader.state.${s.state}`, { date })}</p>
      {s.state === "ended" ? (
        <a className="pub-btn pub-auto" href={home}>{t("mail.ended.cta")}</a>
      ) : (
        <>
          <p className="s">
            {s.card
              ? t("reader.card", { brand: s.card.brand.charAt(0).toUpperCase() + s.card.brand.slice(1), last4: s.card.last4, exp: `${String(s.card.month).padStart(2, "0")}/${s.card.year}` })
              : s.provider === "stripe" ? t("reader.cardUnknown") : s.method?.kind === "paypal" ? "PayPal" : s.method?.kind === "sepa" ? (s.method.last4 ? t("reader.sepa", { last4: s.method.last4 }) : t("reader.sepaPlain")) : t("reader.methodUnknown")}
          </p>
          <div className="pub-bar">
            {s.state === "ending" ? (
              s.resumable && <form action={resumeSubscription}>{hidden}<Submit className="pub-btn pub-auto">{t("reader.resume")}</Submit></form>
            ) : (
              <>
                <form action={changeCard}>{hidden}<Submit className="pub-btn pub-auto">{t(s.provider === "stripe" ? "reader.changeCard" : s.state === "late" ? "reader.payLate" : "reader.changeMethod")}</Submit></form>
                {offer && <a className="pub-link" href={`?switch=${encodeURIComponent(s.id)}`}>{t(`reader.switch.${offer.kind}`)}</a>}
                {planned && <form action={keepPlan}>{hidden}<Submit className="pub-link">{t(s.plannedTo === "year" ? "reader.switch.undoYear" : "reader.switch.undo")}</Submit></form>}
                <a className="pub-link" href={`?cancel=${encodeURIComponent(s.id)}`}>{t("reader.cancel")}</a>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
