import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { adminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { journeyFromQuery } from "@/lib/activity";
import { missingServerVars, stripeConfigured } from "@/lib/server-env";
import { BRAND_DEFAULT, logoUrl, type Brand } from "@/lib/brand";
import { OFFER_COLUMNS, PERIODS, yearlySaving, type Offer } from "@/lib/offers";
import { hasOption } from "@/lib/options";
import { readerUrls } from "@/lib/reader-account";
import { CheckoutButton } from "@/components/CheckoutButton";
import { LangSwitch } from "@/components/LangSwitch";
import { PubOffer } from "@/components/PubOffer";
import { PubShell } from "@/components/PubShell";
import { stripeLive } from "@/lib/server-env";

type Params = { params: Promise<{ locale: string; slug: string }> };
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

async function load(slug: string) {
  const db = adminClient();
  const { data: tenant, error } = await db.from("tenants").select("id, name, suspended_at").eq("slug", slug).maybeSingle();
  if (error) console.error("public page: tenant lookup failed", error.code, error.message);
  if (!tenant) return null;
  const t = tenant as { id: string; name: string; suspended_at: string | null };
  const [{ data: acc }, { data: offers }, { data: brand }, paper] = await Promise.all([
    db.from("stripe_accounts").select("charges_enabled").eq("tenant_id", t.id).eq("livemode", stripeLive()).maybeSingle(),
    db.from("offers").select(OFFER_COLUMNS).eq("tenant_id", t.id).eq("active", true).in("kind", PERIODS).gt("price_cents", 0).order("created_at").order("kind"),
    db.from("brand_settings").select("primary_color, accent_color, bg_color, font, corners, headline, tagline, logo_path").eq("tenant_id", t.id).maybeSingle(),
    hasOption(t.id, "print"),
  ]);
  return {
    id: t.id,
    paper,
    name: t.name,
    open: !t.suspended_at && !!(acc as { charges_enabled: boolean } | null)?.charges_enabled,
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
  const { id, name, paper, open, brand } = data;
  // Lien réservé : cette offre seule. Les offres réservées ne sont jamais citées ailleurs.
  const wanted = typeof query.offer === "string" ? query.offer : null;
  const linked = wanted ? data.offers.find((o) => o.id === wanted) : undefined;
  const listed = data.offers.filter((o) => !o.link_only);
  const offers = linked ? [linked] : listed;
  const { account } = await readerUrls({ tenantId: id, name, slug }, locale);
  const save = yearlySaving(offers);
  return (
    <PubShell brand={brand} name={name} logo={logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, brand.logo_path)} aside={<LangSwitch query={linked ? `?offer=${linked.id}` : ""} />}>
      {ok ? (
        <>
          <h1>{t("pub.thanksTitle")}</h1>
          <p className="lead">{t("pub.thanksLead")}</p>
        </>
      ) : (
        <>
          <h1>{brand.headline || t("pub.title", { brand: name })}</h1>
          <p className="lead">{brand.tagline || t("pub.lead")}</p>
          {wanted && !linked && <p className="msg">{t("pub.offerGone")}</p>}
          {!open || offers.length === 0 ? (
            <p className="msg">{t("pub.soon")}</p>
          ) : (
            <div className="pub-offers">
              {offers.map((o) => (
                <PubOffer key={o.id} offer={{ ...o, print: paper && o.print }} save={save}>
                  <CheckoutButton slug={slug} offer={o.id} label={t("pub.subscribe")} journey={journey} />
                </PubOffer>
              ))}
            </div>
          )}
          {linked && listed.some((o) => o.id !== linked.id) && <a className="pub-link" href="?">{t("pub.allOffers")}</a>}
          <p className="note">{t("pub.secure")}</p>
        </>
      )}
      <a className="pub-link" href={account}>{t("reader.link")}</a>
    </PubShell>
  );
}
