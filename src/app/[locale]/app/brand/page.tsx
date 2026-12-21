import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale, intlLocale } from "@/i18n/routing";
import { canEditOffers, requireTenant } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { BRAND_DEFAULT, logoUrl, type Brand } from "@/lib/brand";
import { BrandStudio } from "@/components/BrandStudio";
import { aiConfigured } from "@/lib/brand-ai";
import { DomainCard, type DomainRow } from "@/components/DomainCard";
import { domainsConfigured } from "@/lib/vercel-domains";

export default async function BrandPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  const t = await getTranslations({ locale });
  const supabase = await createClient();
  const [{ data: brand }, { data: offers }, { data: domain }] = await Promise.all([
    supabase.from("brand_settings").select("primary_color, accent_color, bg_color, font, corners, headline, tagline, logo_path").eq("tenant_id", tenant.id).maybeSingle(),
    supabase.from("offers").select("kind, price_cents").eq("tenant_id", tenant.id).eq("active", true).in("kind", ["month", "year"]).gt("price_cents", 0),
    supabase.from("custom_domains").select("hostname, verified, dns_ok, records, checked_at").eq("tenant_id", tenant.id).maybeSingle(),
  ]);
  const b = { ...BRAND_DEFAULT, ...((brand as Partial<Brand> | null) ?? {}) } as Brand;
  const fmt = new Intl.NumberFormat(intlLocale[locale], { style: "currency", currency: "EUR" });
  const list = ((offers ?? []) as { kind: "month" | "year"; price_cents: number }[])
    .sort((a) => (a.kind === "month" ? -1 : 1))
    .map((o) => ({ kind: o.kind, price: fmt.format(o.price_cents / 100) }));
  return (
    <>
      <div className="row between">
        <div className="stack" style={{ gap: 6 }}>
          <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("brand.title")}</h1>
          <p className="lead">{t("brand.lead")}</p>
        </div>
        <a className="ghost" href={`/${locale}/s/${tenant.slug}`} target="_blank" rel="noopener">{t("brand.open")}</a>
      </div>
      <BrandStudio
        initial={b}
        name={tenant.name}
        logo={logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, b.logo_path)}
        offers={list}
        canEdit={canEditOffers(role)}
        aiReady={aiConfigured()}
      />
      {(brand || domain) && (
        <DomainCard
        domain={domain as DomainRow}
        fallbackUrl={`${env().NEXT_PUBLIC_SITE_URL}/${locale}/s/${tenant.slug}`}
        canEdit={canEditOffers(role)}
        available={domainsConfigured()}
      />
      )}
    </>
  );
}
