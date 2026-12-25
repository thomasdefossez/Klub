import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale, intlLocale } from "@/i18n/routing";
import { adminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { journeyFromQuery } from "@/lib/activity";
import { missingServerVars, stripeConfigured } from "@/lib/server-env";
import { BRAND_DEFAULT, logoUrl, type Brand } from "@/lib/brand";
import { hasOption } from "@/lib/options";
import { readerUrls } from "@/lib/reader-account";
import { CheckoutButton } from "@/components/CheckoutButton";
import { LangSwitch } from "@/components/LangSwitch";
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
    db.from("offers").select("kind, price_cents, print").eq("tenant_id", t.id).eq("active", true).in("kind", ["month", "year"]).gt("price_cents", 0),
    db.from("brand_settings").select("primary_color, accent_color, bg_color, font, corners, headline, tagline, logo_path").eq("tenant_id", t.id).maybeSingle(),
    hasOption(t.id, "print"),
  ]);
  return {
    id: t.id,
    paper,
    name: t.name,
    open: !t.suspended_at && !!(acc as { charges_enabled: boolean } | null)?.charges_enabled,
    offers: ((offers ?? []) as { kind: "month" | "year"; price_cents: number; print: boolean }[]).sort((a) => (a.kind === "month" ? -1 : 1)),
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

// Page d'abonnement publique d'un client, à ses couleurs. Lecture serveur limitée au nom, aux formules actives et à l'apparence.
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
  const { id, name, paper, open, offers, brand } = data;
  const { account } = await readerUrls({ tenantId: id, name, slug }, locale);
  const fmt = new Intl.NumberFormat(intlLocale[locale], { style: "currency", currency: "EUR" });
  const month = offers.find((o) => o.kind === "month")?.price_cents;
  const year = offers.find((o) => o.kind === "year")?.price_cents;
  const save = month && year ? Math.round((1 - year / (12 * month)) * 100) : 0;
  return (
    <PubShell brand={brand} name={name} logo={logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, brand.logo_path)} aside={<LangSwitch />}>
      {ok ? (
        <>
          <h1>{t("pub.thanksTitle")}</h1>
          <p className="lead">{t("pub.thanksLead")}</p>
        </>
      ) : (
        <>
          <h1>{brand.headline || t("pub.title", { brand: name })}</h1>
          <p className="lead">{brand.tagline || t("pub.lead")}</p>
          {!open || offers.length === 0 ? (
            <p className="msg">{t("pub.soon")}</p>
          ) : (
            <div className="pub-offers">
              {offers.map((o) => (
                <div className={`pub-offer${o.kind === "year" && save > 0 ? " best" : ""}`} key={o.kind}>
                  {o.kind === "year" && save > 0 && <span className="pub-badge">{t("pub.saveBadge", { n: save })}</span>}
                  <b>{t(`offer.${o.kind}`)}</b>
                  <span><span className="pub-price">{fmt.format(o.price_cents / 100)}</span> <span className="s">{t(o.kind === "month" ? "pub.perMonth" : "pub.perYear")}</span></span>
                  <span className="s">{t(`offerDesc.${o.kind}`)}</span>
                  {paper && o.print && <span className="s">{t("pub.print")}</span>}
                  <CheckoutButton slug={slug} kind={o.kind} label={t("pub.subscribe")} journey={journey} />
                </div>
              ))}
            </div>
          )}
          <p className="note">{t("pub.secure")}</p>
        </>
      )}
      <a className="pub-link" href={account}>{t("reader.link")}</a>
    </PubShell>
  );
}
