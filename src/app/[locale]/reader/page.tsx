import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { intlLocale, isLocale } from "@/i18n/routing";
import { assistantConfig } from "@/lib/assistant";
import { BRAND_DEFAULT, logoUrl, type Brand } from "@/lib/brand";
import { requireTenant } from "@/lib/dal";
import { env } from "@/lib/env";
import { euros, OFFER_COLUMNS, PER, PERIODS, yearlySaving, type Offer } from "@/lib/offers";
import { hasOption } from "@/lib/options";
import { paypalOpen, paypalStatus } from "@/lib/paypal";
import { paywallSettings } from "@/lib/paywall-config";
import { addMonths, demoInvoices, demoRecap, demoSub, DEMO_STATES, EXAMPLE_OFFERS, firstPayment, otherOffer, WALK, type DemoState, type WalkStep } from "@/lib/reader-demo";
import { CHEAPER_COLUMNS, isReason, RETENTION_COLUMNS, stayFor, type CheaperOffer, type RetentionSettings } from "@/lib/retention-rules";
import { stripeLive } from "@/lib/server-env";
import { stancerOpen, stancerStatus } from "@/lib/stancer";
import { createClient } from "@/lib/supabase/server";
import { LangSwitch } from "@/components/LangSwitch";
import { PubIntro, PubOffers } from "@/components/PubOffers";
import { PubShell } from "@/components/PubShell";
import { PrintCard } from "@/components/ReaderPrint";
import { CancelRecap, planLabel, ReaderInvoices, SubCard, SwitchRecap, type Demo } from "@/components/ReaderScreens";
import { WalkArticle } from "@/components/WalkArticle";

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const NOTICES = ["cancelled", "resumed", "switchedYear", "switchedMonth", "switchPlanned", "cardSaved", "monthGiven", "pausePlanned"] as const;
const HINTS = ["invoice", "paypal"] as const;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: (await getTranslations({ locale }))("walk.open"), robots: { index: false } };
}

// « Voir comme un lecteur » : le média connecté parcourt tout le chemin, du paywall à l'espace abonné, avec ses offres et ses couleurs.
// Lecture seule : aucun formulaire actif, aucun appel au prestataire de paiement, aucun abonné créé. L'avancement tient dans l'adresse.
export default async function ReaderWalk({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant } = await requireTenant(locale);
  const q = await searchParams;
  const t = await getTranslations({ locale });
  const supabase = await createClient();
  const [{ data: look }, { data: rows, error }, { data: acc }, paper, paypal, stancer] = await Promise.all([
    supabase.from("brand_settings").select("primary_color, accent_color, bg_color, font, corners, layout, headline, tagline, logo_path").eq("tenant_id", tenant.id).maybeSingle(),
    supabase.from("offers").select(OFFER_COLUMNS).eq("tenant_id", tenant.id).eq("active", true).eq("link_only", false).in("kind", PERIODS).gt("price_cents", 0).order("created_at").order("kind"),
    supabase.from("stripe_accounts").select("charges_enabled").eq("tenant_id", tenant.id).eq("livemode", stripeLive()).maybeSingle(),
    hasOption(tenant.id, "print"),
    paypalStatus(tenant.id).then(async (p) => !!p?.ready && (await paypalOpen())),
    stancerStatus(tenant.id).then(async (s) => !!s?.ready && (await stancerOpen())),
  ]);
  if (error) throw new Error(`reader walk: ${error.code}`); // ne pas faire croire qu'il n'a aucune offre
  const brand = { ...BRAND_DEFAULT, ...((look as Partial<Brand> | null) ?? {}) } as Brand;
  const own = (rows ?? []) as Offer[];
  const offers = own.length ? own : EXAMPLE_OFFERS;
  const stripe = !!(acc as { charges_enabled: boolean } | null)?.charges_enabled;
  const open = stripe || stancer || paypal;
  const card = stancer || stripe || !paypal; // rien de relié : la visite montre le paiement par carte

  const step: WalkStep = WALK.find((s) => s === q.step) ?? "article";
  const mine = offers.find((o) => o.id === q.offer) ?? offers[0]!;
  const provider = paypal && (q.pay === "paypal" || !card) ? "paypal" : stancer ? "stancer" : "stripe";
  const state: DemoState = DEMO_STATES.find((s) => s === q.state) ?? "active";

  // Un lien garde la formule et le moyen de paiement choisis
  const chosen = { offer: mine.id, ...(provider === "paypal" && { pay: "paypal" }) };
  const link = (to: WalkStep, extra: Record<string, string> = {}) => `/${locale}/reader?${new URLSearchParams({ step: to, ...chosen, ...extra })}`;
  const demo: Demo = (to) => link("account", { ...(state !== "active" && to.n !== "resumed" && !to.offer && { state, ...(typeof q.months === "string" && { months: q.months }) }), ...to });

  const at = WALK.indexOf(step);
  const next = WALK[at + 1];
  const app = `/${locale}/app`;
  const to = (href: string) => {
    const Out = (c: React.ReactNode) => <Link href={href}>{c}</Link>;
    return Out;
  };
  const settings = step === "article" ? await paywallSettings(tenant.id) : null;
  const assistant = step === "account" ? await assistantConfig(tenant.id) : null;
  const withPaper = paper && mine.print;
  const hints: React.ReactNode[] = [
    step === "pay" ? (provider === "paypal" ? t("walk.hint.payPaypal") : t("walk.hint.pay", { provider: provider === "stancer" ? "Stancer" : "Stripe" })) : t(`walk.hint.${step}`),
    settings?.mode === "metered" && t("paywall.set.meteredView", { n: settings.free_articles }),
    step === "offers" && !own.length && t.rich("walk.examples", { a: to(`${app}/offers`) }),
    step === "offers" && !!own.length && !open && t.rich("walk.closed", { a: to(`${app}/account`) }),
    step === "pay" && withPaper && t("walk.hint.payPaper"),
    assistant?.room && t("walk.assistant"),
  ].filter(Boolean);

  const bar = (
    <header className="walk-bar">
      <div className="walk-in">
        <div className="walk-row">
          <strong>{t("walk.safe")}</strong>
          <Link className="ghost" href={`${app}/paywall`}>{t("walk.quit")}</Link>
        </div>
        <div className="walk-row">
          <nav className="walk-steps" aria-label={t("walk.steps")}>
            {WALK.map((s, i) => <Link key={s} href={link(s)} aria-current={s === step ? "step" : undefined}><span className="walk-n">{i + 1}</span> <span className="walk-name">{t(`walk.step.${s}`)}</span></Link>)}
          </nav>
          <Link className="btn walk-next" href={next ? link(next) : `${app}/paywall`}>{t(next ? "walk.next" : "walk.end")}</Link>
        </div>
        <p>{hints.map((h, i) => <span key={i}>{i > 0 && " "}{h}</span>)}</p>
      </div>
    </header>
  );

  if (step === "article" || step === "read") {
    return <div className="walk walk-full">{bar}<WalkArticle key={step} mode={step === "read" ? "read" : "paywall"} offers={link("offers")} read={link("read")} /></div>;
  }

  const money = (c: number) => euros(intlLocale[locale], c);
  const shell = (children: React.ReactNode) => (
    <div className="walk">
      {bar}
      <PubShell brand={brand} name={tenant.name} logo={logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, brand.logo_path)} aside={<LangSwitch query={`?${new URLSearchParams({ step, ...chosen, ...(state !== "active" && { state }) })}`} />}>{children}</PubShell>
    </div>
  );
  const account = <Link className="pub-link" href={link("account")}>{t("reader.link")}</Link>;

  if (step === "offers") {
    const save = yearlySaving(offers);
    return shell(
      <>
        <PubIntro layout={brand.layout} title={brand.headline || t("pub.title", { brand: tenant.name })} lead={brand.tagline || t("pub.lead")} />
        <PubOffers
          layout={brand.layout}
          save={save}
          items={offers.map((o) => ({ id: o.id, offer: { ...o, print: paper && o.print }, action: (
            <>
              {card && <Link className="pub-btn" href={`/${locale}/reader?${new URLSearchParams({ step: "pay", offer: o.id })}`}>{t(paypal ? "pub.paypal.card" : "pub.subscribe")}</Link>}
              {paypal && <Link className={card ? "pub-btn alt walk-second" : "pub-btn"} href={`/${locale}/reader?${new URLSearchParams({ step: "pay", offer: o.id, pay: "paypal" })}`}>{t("pub.paypal.button")}</Link>}
            </>
          ) }))}
        />
        <p className="note">{t(stancer ? (paypal ? "pub.secureStancerPayPal" : "pub.secureStancer") : card && paypal ? "pub.paypal.secureBoth" : paypal ? "pub.paypal.secure" : "pub.secure")}</p>
        {account}
      </>,
    );
  }

  const label = mine.name ?? t(`offer.${mine.kind}`);
  if (step === "pay") {
    const intro = mine.intro_price_cents !== null && mine.intro_periods ? { cents: mine.intro_price_cents, n: mine.intro_periods } : null;
    return shell(
      <>
        <h1>{t("walk.step.pay")}</h1>
        <div className="pub-card pub-narrow">
          <dl className="pub-dl">
            <dt>{t("reader.subscription")}</dt>
            <dd>{label} · {intro ? `${money(intro.cents)} ${t(`pub.introFor.${mine.kind}`, { n: intro.n })}, ${t("pub.then", { price: money(mine.price_cents) })} ${t(PER[mine.kind])}` : `${money(mine.price_cents)} ${t(PER[mine.kind])}`}</dd>
            <dt>{t("walk.today")}</dt><dd>{money(firstPayment(mine))}</dd>
          </dl>
          <Link className="pub-btn" href={link("welcome")}>{t("walk.skip")}</Link>
        </div>
        <Link className="pub-link" href={link("offers")}>{t("pub.buy.back")}</Link>
      </>,
    );
  }

  if (step === "welcome") {
    return shell(
      <>
        <h1>{t("pub.thanksTitle")}</h1>
        <p className="lead">{t(provider === "paypal" ? "pub.paypal.paid" : provider === "stancer" ? "pub.paid.lead" : "pub.thanksLead")}</p>
        {account}
      </>,
    );
  }

  const now = new Date();
  const other = otherOffer(offers, mine);
  // Ce que ce média propose à qui résilie, avec l'offre qu'il a choisie
  const { data: ret } = await supabase.from("retention_settings").select(RETENTION_COLUMNS).eq("tenant_id", tenant.id).maybeSingle();
  const retention = ret as RetentionSettings | null;
  const { data: low } = retention?.offer_id ? await supabase.from("offers").select(CHEAPER_COLUMNS).eq("id", retention.offer_id).eq("tenant_id", tenant.id).eq("active", true).maybeSingle() : { data: null };
  const cheaper = low as CheaperOffer | null;
  const sub = demoSub(mine, provider, state, state === "cheaper" ? cheaper : other, now, [1, 2, 3].find((n) => String(n) === q.months));
  const plan = planLabel(t, locale, sub, mine.name);
  const common = { s: sub, locale, home: demo({}), plan, hidden: null, demo };
  const reason = isReason(q.why) ? q.why : null;
  const asked = retention?.enabled ? { reason, stay: reason && stayFor({ settings: retention, reason, sub: { ...sub, stayable: sub.stayable && !(mine.intro_price_cents !== null && (mine.intro_periods ?? 0) > 1) }, offer: cheaper, paper: mine.print, used: [], now: now.getTime() / 1000 }) } : null;
  if (q.view === "cancel" && sub.state === "active") return shell(<CancelRecap {...common} asked={asked} brand={tenant.name} email={t("walk.email")} />);
  if (q.view === "switch" && other && sub.switchable) return shell(<SwitchRecap {...common} offer={other} recap={demoRecap(sub, mine, other, now)} />);

  const notice = NOTICES.find((n) => n === q.n);
  const hint = HINTS.find((n) => n === q.n);
  return shell(
    <>
      <h1>{t("reader.title")}</h1>
      <div className="pub-bar">
        <span className="s">{t("reader.loggedAs", { email: t("walk.email") })}</span>
        <Link className="pub-link" href={link("article")}>{t("pw.logout")}</Link>
      </div>
      {(notice || hint) && <p className="msg" role="status">{notice ? t(`reader.notice.${notice}`) : t(`walk.${hint!}`)}</p>}
      <SubCard {...common} home={link("offers")} offer={sub.switchable ? other : null} />
      {withPaper && (
        // Vrais formulaires, rendus inertes : à regarder seulement
        <div inert>
          <PrintCard
            site={{ name: tenant.name, slug: tenant.slug }}
            locale={locale}
            p={{
              name: t("walk.name"),
              address: { recipient: t("walk.name"), line1: t("walk.street"), line2: null, postcode: "75020", city: "Paris", country: "FR", status: "ok", reason: null, std_line1: null, std_postcode: null, std_city: null },
              pause: null,
              copies: [{ id: "example", title: tenant.name, ship_on: addMonths(now, 1).toISOString().slice(0, 10), returned_at: null, reported_at: null, resent: null, carried: false }],
            }}
          />
        </div>
      )}
      <ReaderInvoices list={demoInvoices(mine, provider, now)} locale={locale} demo={demo} />
    </>,
  );
}
