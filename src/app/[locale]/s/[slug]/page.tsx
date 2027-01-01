import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { intlLocale, isLocale } from "@/i18n/routing";
import { adminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { journeyFromQuery } from "@/lib/activity";
import { missingServerVars, stripeConfigured } from "@/lib/server-env";
import { BRAND_DEFAULT, logoUrl, type Brand } from "@/lib/brand";
import { euros, OFFER_COLUMNS, PER, PERIODS, yearlySaving, type Offer } from "@/lib/offers";
import { hasOption } from "@/lib/options";
import { readerUrls } from "@/lib/reader-account";
import { DONATION_COLUMNS, type DonationSettings } from "@/lib/donation-rules";
import { type ReceiptSettings } from "@/lib/receipt-rules";
import { CheckoutButton } from "@/components/CheckoutButton";
import { GiveCard } from "@/components/GiveCard";
import { LangSwitch } from "@/components/LangSwitch";
import { PubIntro, PubOffers } from "@/components/PubOffers";
import { PubShell } from "@/components/PubShell";
import { PayPalButton } from "@/components/PayPalForms";
import { paypalOpen, paypalStatus } from "@/lib/paypal";
import { subscriptionResult } from "@/lib/paypal-billing";
import { StancerCheckout } from "@/components/StancerCheckout";
import { stancerOpen, stancerStatus } from "@/lib/stancer";
import { firstPaymentResult } from "@/lib/stancer-billing";
import { stripeLive } from "@/lib/server-env";
import { uuidSchema } from "@/lib/validation";

type Params = { params: Promise<{ locale: string; slug: string }> };
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

async function load(slug: string) {
  const db = adminClient();
  const { data: tenant, error } = await db.from("tenants").select("id, name, suspended_at").eq("slug", slug).maybeSingle();
  if (error) console.error("public page: tenant lookup failed", error.code, error.message);
  if (!tenant) return null;
  const t = tenant as { id: string; name: string; suspended_at: string | null };
  const [{ data: acc }, { data: offers }, { data: brand }, paper, paypal, stancer, { data: give }] = await Promise.all([
    db.from("stripe_accounts").select("charges_enabled").eq("tenant_id", t.id).eq("livemode", stripeLive()).maybeSingle(),
    db.from("offers").select(OFFER_COLUMNS).eq("tenant_id", t.id).eq("active", true).in("kind", PERIODS).gt("price_cents", 0).order("created_at").order("kind"),
    db.from("brand_settings").select("primary_color, accent_color, bg_color, font, corners, layout, headline, tagline, logo_path").eq("tenant_id", t.id).maybeSingle(),
    hasOption(t.id, "print"),
    paypalStatus(t.id).then(async (p) => !!p?.ready && (await paypalOpen())),
    stancerStatus(t.id).then(async (s) => !!s?.ready && (await stancerOpen())),
    db.from("donation_settings").select(`${DONATION_COLUMNS}, receipt, partner_name, partner_url`).eq("tenant_id", t.id).eq("enabled", true).maybeSingle(),
  ]);
  return {
    id: t.id,
    paper,
    name: t.name,
    /** Les cartes passent par Stancer si le média l'a choisi, sinon par Stripe */
    stancer: !t.suspended_at && stancer,
    stripe: !t.suspended_at && !!(acc as { charges_enabled: boolean } | null)?.charges_enabled,
    paypal: !t.suspended_at && paypal,
    give: give as (DonationSettings & ReceiptSettings) | null,
    offers: (offers ?? []) as Offer[],
    brand: { ...BRAND_DEFAULT, ...((brand as Partial<Brand> | null) ?? {}) } as Brand,
  };
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isLocale(locale) || !SLUG.test(slug) || !stripeConfigured()) return { robots: { index: false } };
  const data = await load(slug);
  const t = await getTranslations({ locale });
  return { title: data ? data.brand.headline || t("pub.title", { brand: data.name }) : undefined, robots: { index: false } };
}

// Page d'abonnement publique d'un client, à ses couleurs. Lecture serveur limitée au nom, aux offres actives et à l'apparence.
export default async function PublicPage({ params, searchParams }: Params & { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { locale, slug } = await params;
  if (!isLocale(locale) || !SLUG.test(slug)) notFound();
  if (!stripeConfigured()) {
    console.error("public page: payments not configured, missing", missingServerVars().join(", "));
    notFound();
  }
  const query = await searchParams;
  const { ok } = query;
  const journey = journeyFromQuery(query);
  const t = await getTranslations({ locale });
  const data = await load(slug);
  if (!data) notFound();
  const { id, name, paper, stripe, stancer, paypal, brand } = data;
  const card = stripe || stancer;
  const give = stripe && data.give?.purpose ? { ...data.give, purpose: data.give.purpose } : null;
  const asked = uuidSchema.safeParse(query.pp); // retour de PayPal
  const back = asked.success ? await subscriptionResult(id, asked.data) : null;
  const charge = uuidSchema.safeParse(query.paid); // retour de Stancer
  const paid = charge.success ? await firstPaymentResult(id, charge.data) : null;
  // Lien réservé : cette offre seule. Les offres réservées ne sont jamais citées ailleurs.
  const wanted = typeof query.offer === "string" ? query.offer : null;
  const linked = wanted ? data.offers.find((o) => o.id === wanted) : undefined;
  const listed = data.offers.filter((o) => !o.link_only);
  const offers = linked ? [linked] : listed;
  const { account } = await readerUrls({ tenantId: id, name, slug }, locale);
  const save = yearlySaving(offers);
  const selling = (card || paypal) && offers.length > 0;
  const onlyGifts = !!give && !selling;
  // Payer par Stancer : les coordonnées d'abord, sur cette même page (le domaine du client n'en sert pas d'autre)
  const buying = stancer && typeof query.buy === "string" ? offers.find((o) => o.id === query.buy) : undefined;
  // Le parcours (?kp=&kr=&kt=) suit jusqu'au paiement
  const link = (extra: Record<string, string>) => {
    const q = new URLSearchParams({ ...(linked && { offer: linked.id }), ...Object.fromEntries((["kp", "kr", "kt"] as const).flatMap((k) => (typeof query[k] === "string" ? [[k, query[k]]] : []))), ...extra }).toString();
    return q ? `?${q}` : "?";
  };
  const money = (c: number) => euros(intlLocale[locale], c);
  const intro = buying?.intro_periods ? buying.intro_price_cents : null;
  const due = intro ?? buying?.price_cents ?? 0;
  return (
    <PubShell brand={brand} name={name} logo={logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, brand.logo_path)} aside={<LangSwitch query={charge.success ? `?paid=${charge.data}` : buying ? link({ buy: buying.id }) : asked.success ? `?pp=${asked.data}` : linked ? `?offer=${linked.id}` : ""} />}>
      {query.given ? (
        <>
          <h1>{t("pub.give.thanksTitle")}</h1>
          <p className="lead" role="status">{t("pub.give.thanksLead", { brand: name })}</p>
          <a className="pub-link" href="?">{t("pub.give.back")}</a>
        </>
      ) : ok ? (
        <>
          <h1>{t("pub.thanksTitle")}</h1>
          <p className="lead">{t("pub.thanksLead")}</p>
        </>
      ) : back === "paid" || back === "waiting" ? (
        <>
          <h1>{t(back === "paid" ? "pub.thanksTitle" : "pub.paypal.waitingTitle")}</h1>
          <p className="lead" role="status">{t(`pub.paypal.${back}`)}</p>
        </>
      ) : paid === "paid" || paid === "waiting" ? (
        <>
          <h1>{t(paid === "paid" ? "pub.thanksTitle" : "pub.paid.waitingTitle")}</h1>
          <p className="lead" role="status">{t(paid === "paid" ? "pub.paid.lead" : "pub.paid.waiting")}</p>
        </>
      ) : buying ? (
        <>
          <h1>{t("pub.buy.title")}</h1>
          <div className="pub-card pub-narrow">
            <p><b>{buying.name ?? t(`offer.${buying.kind}`)}</b> · {intro !== null ? `${money(intro)} ${t(`pub.introFor.${buying.kind}`, { n: buying.intro_periods! })}, ${t("pub.then", { price: money(buying.price_cents) })} ${t(PER[buying.kind])}` : `${money(buying.price_cents)} ${t(PER[buying.kind])}`}</p>
            <StancerCheckout slug={slug} offer={buying.id} paper={paper && buying.print} journey={journey} label={due > 0 ? t("pub.buy.pay", { amount: money(due) }) : t("pub.buy.free")} />
            <p className="s">{due === 0 && `${t("pub.buy.check")} `}{t("pub.buy.renew", { price: money(buying.price_cents), per: t(PER[buying.kind]) })}</p>
          </div>
          <a className="pub-link" href={link({})}>{t("pub.buy.back")}</a>
          <p className="note">{t("pub.secureStancer")}</p>
        </>
      ) : (
        <>
          {paid === "failed" && <p className="msg err" role="alert">{t("pub.paid.failed")}</p>}
          {back === "failed" && <p className="msg err" role="alert">{t("pub.paypal.failed")}</p>}
          <PubIntro layout={brand.layout} title={brand.headline || (onlyGifts ? name : t("pub.title", { brand: name }))} lead={brand.tagline || (onlyGifts ? null : t("pub.lead"))} />
          {wanted && !linked && <p className="msg">{t("pub.offerGone")}</p>}
          {!selling ? (
            !give && <p className="msg">{t("pub.soon")}</p>
          ) : (
            <PubOffers
              layout={brand.layout}
              save={save}
              items={offers.map((o) => ({ id: o.id, offer: { ...o, print: paper && o.print }, action: (
                <>
                  {stancer ? <a className="pub-btn" href={link({ buy: o.id })}>{t(paypal ? "pub.paypal.card" : "pub.subscribe")}</a> : card && <CheckoutButton slug={slug} offer={o.id} label={t(paypal ? "pub.paypal.card" : "pub.subscribe")} journey={journey} />}
                  {paypal && <PayPalButton slug={slug} offer={o.id} journey={journey} main={!card} />}
                </>
              ) }))}
            />
          )}
          {linked && listed.some((o) => o.id !== linked.id) && <a className="pub-link" href="?">{t("pub.allOffers")}</a>}
          {give && !linked && <GiveCard slug={slug} brand={name} purpose={give.purpose} amounts={give.amounts} own={give.receipt === "own"} partner={give.receipt === "partner" && give.partner_url ? { name: give.partner_name!, url: give.partner_url } : null} />}
          <p className="note">{t(onlyGifts ? "pub.secure" : stancer ? (paypal ? "pub.secureStancerPayPal" : "pub.secureStancer") : card && paypal ? "pub.paypal.secureBoth" : paypal ? "pub.paypal.secure" : "pub.secure")}</p>
        </>
      )}
      <a className="pub-link" href={account}>{t("reader.link")}</a>
    </PubShell>
  );
}
