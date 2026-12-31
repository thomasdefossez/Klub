import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { adminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { stripeConfigured } from "@/lib/server-env";
import { BRAND_DEFAULT, logoUrl, type Brand } from "@/lib/brand";
import { emailConfigured } from "@/lib/email";
import { mailDay } from "@/lib/mail-content";
import { stripe } from "@/lib/stripe";
import { applyNewCard } from "@/lib/reader-card";
import { currentReader, loadAccount, readerUrls, siteBySlug, stripeAccountOf, type ReaderSub } from "@/lib/reader-account";
import { switchResult } from "@/lib/paypal-billing";
import { methodResult } from "@/lib/stancer-billing";
import { sendStayEmail, sendSwitchEmail } from "@/lib/reader-mail";
import { confirmCheaper, findStay, retentionOf } from "@/lib/retention";
import { isReason } from "@/lib/retention-rules";
import { uuidSchema } from "@/lib/validation";
import { nextOffer, previewYearly, type NextOffer } from "@/lib/reader-plan";
import { readerLogout } from "@/lib/actions/reader";
import { assistantConfig, currentConversation } from "@/lib/assistant";
import { hasOption } from "@/lib/options";
import { LangSwitch } from "@/components/LangSwitch";
import { ReaderAssistant } from "@/components/ReaderAssistant";
import { PubShell } from "@/components/PubShell";
import { ReaderPrint } from "@/components/ReaderPrint";
import { CancelRecap, planLabel, ReaderInvoices, SubCard, SwitchRecap } from "@/components/ReaderScreens";
import { ReaderLogin } from "@/components/ReaderLogin";
import { Submit } from "@/components/Submit";
import { PrepaidCard } from "@/components/PrepaidCard";

export const maxDuration = 60; // réponse de l’assistant IA comprise

type Params = { params: Promise<{ locale: string; slug: string }> };
const NOTICES = ["cancelled", "cancelledNoMail", "resumed", "switchedYear", "switchedMonth", "switchPlanned", "monthGiven", "pausePlanned", "cardWaiting", "settled", "refused", "review", "addressSaved", "pauseSaved", "pauseEnded", "reported", "continued", "error"] as const;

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

  // Retour de PayPal après un changement de formule
  const switched = uuidSchema.safeParse(q.switched);
  if (switched.success) {
    try {
      const r = await switchResult(site.tenantId, reader.id, switched.data);
      notice = r.ok ? "switchPlanned" : "switchWaiting";
      // Une seule des deux confirmations : offre moins chère acceptée au lieu de résilier, ou simple changement de formule
      if (r.tell && (await confirmCheaper(site.tenantId, reader.id))) await sendStayEmail({ site, reader, locale, urls }, { kind: "cheaper", on: Date.parse(r.tell.on) / 1000, cents: r.tell.cents, period: r.tell.kind }, null);
      else if (r.tell && r.tell.kind !== "quarter") await sendSwitchEmail({ site, reader, locale, urls }, r.tell.cents, new Date(r.tell.on), { later: r.tell.kind });
    } catch (e) {
      console.error("reader switch: paypal result failed", e instanceof Error ? e.message : "unknown");
      notice = "switchWaiting";
    }
  }

  // Retour de Stancer après la saisie d'une carte
  const charge = uuidSchema.safeParse(q.method);
  if (charge.success) {
    try {
      notice = await methodResult(site.tenantId, reader.id, charge.data);
    } catch (e) {
      console.error("reader card: stancer result failed", e instanceof Error ? e.message : "unknown");
      notice = "cardWaiting"; // l'appel de Stancer ou le passage quotidien prendra le relais
    }
  }

  let loaded: Awaited<ReturnType<typeof loadAccount>> | null = null;
  try {
    loaded = await loadAccount(site, reader);
  } catch (e) {
    console.error("reader account: stripe read failed", e instanceof Error ? e.name : "unknown");
  }
  const hidden = (sub?: string) => (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="slug" value={slug} />
      {sub && <input type="hidden" name="sub" value={sub} />}
    </>
  );
  const names = await offerNames(site.tenantId);
  const plan = (s: ReaderSub) => planLabel(t, locale, s, names.get(s.offerId ?? ""));

  // Étape 2 de la résiliation : récapitulatif, puis un seul bouton
  const leaving = loaded?.subs.find((s) => s.id === q.cancel && (s.state === "active" || s.state === "late" || s.state === "paused"));
  if (leaving) {
    // Une panne ici ne doit jamais empêcher de résilier : la page s'affiche alors sans la question
    const asked = await (async () => {
      if (!(await retentionOf(site.tenantId))) return null;
      const reason = isReason(q.why) ? q.why : null;
      return { reason, stay: reason && (await findStay(site, reader, leaving, reason)) };
    })().catch((e) => {
      console.error("reader account: retention unavailable", e instanceof Error ? e.message : "unknown");
      return null;
    });
    return shell(<CancelRecap asked={asked} s={leaving} locale={locale} brand={site.name} email={reader.email} home={urls.account} plan={plan(leaving)} hidden={hidden(leaving.id)} />);
  }

  // Récapitulatif du changement de formule : montant exact et date, puis un seul bouton
  const offers = new Map(await Promise.all((loaded?.subs ?? []).map(async (s) => [s.id, await nextOffer(site, s)] as const)));
  const moving = loaded?.subs.find((s) => s.id === q.switch);
  const offer = moving && offers.get(moving.id);
  if (loaded && moving && offer) {
    const recap = await switchRecap(loaded.account, moving, offer);
    if (recap) return shell(<SwitchRecap s={moving} offer={offer} recap={recap} locale={locale} home={urls.account} plan={plan(moving)} hidden={hidden(moving.id)} review={notice === "review"} />);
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
      ) : loaded.subs.length === 0 && reader.imported && reader.status !== "paused" ? (
        notice !== "continued" && <PrepaidCard site={site} reader={reader} locale={locale} home={urls.home} hidden={hidden()} />
      ) : loaded.subs.length === 0 ? (
        <div className="pub-card">
          <strong>{reader.gift ? t("reader.gift", { brand: site.name }) : t(`reader.manual.${reader.status}`)}</strong>
          <p>{!reader.gift ? t("reader.manualHelp", { brand: site.name }) : reader.gift.until ? t("reader.giftUntil", { date: mailDay(locale).format(new Date(`${reader.gift.until}T12:00:00Z`)) }) : t("reader.giftHelp")}</p>
        </div>
      ) : (
        loaded.subs.map((s) => <SubCard key={s.id} s={s} locale={locale} home={urls.home} plan={plan(s)} hidden={hidden(s.id)} offer={offers.get(s.id) ?? null} />)
      )}
      <ReaderPrint site={site} reader={reader} locale={locale} />
      {talk && (assistant?.room || talk.messages.length > 0) && <ReaderAssistant slug={slug} brand={site.name} home={urls.home} canContact={emailConfigured()} tickets={tickets} initial={talk} />}
      {loaded && <ReaderInvoices list={loaded.invoices} locale={locale} />}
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
  if (offer.kind === "month" || sub.provider !== "stripe") return sub.until ? { at, amountCents: offer.price_cents, next: sub.until } : null;
  if (!account) return null;
  try {
    const { amountCents } = await previewYearly(account, sub, offer, at);
    return { at, amountCents, next: Math.floor(now.setUTCFullYear(now.getUTCFullYear() + 1) / 1000) };
  } catch (e) {
    console.error("reader switch: preview failed", e instanceof Error ? e.name : "unknown");
    return null;
  }
}
