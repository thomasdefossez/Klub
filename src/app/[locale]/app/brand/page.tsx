import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { canEditOffers, getUser, requireTenant } from "@/lib/dal";
import { OFFER_COLUMNS, PERIODS, type Offer } from "@/lib/offers";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { BRAND_DEFAULT, logoUrl, type Brand } from "@/lib/brand";
import { DonationCard } from "@/components/DonationCard";
import { BrandStudio } from "@/components/BrandStudio";
import { aiConfigured } from "@/lib/brand-ai";
import { DomainCard, type DomainRow } from "@/components/DomainCard";
import { domainsConfigured } from "@/lib/vercel-domains";
import { MailPreviews } from "@/components/MailPreviews";
import { subscribeUrl } from "@/lib/paywall-config";
import { emailConfigured } from "@/lib/email";
import { sampleContext } from "@/lib/mail-sample-context";
import { samplePreviews } from "@/lib/mail-samples";

export default async function BrandPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  const t = await getTranslations({ locale });
  const supabase = await createClient();
  const email = (await getUser())?.email ?? "";
  const [{ data: brand }, { data: offers }, { data: domain }, { data: settings }, mails, page] = await Promise.all([
    supabase.from("brand_settings").select("primary_color, accent_color, bg_color, font, corners, layout, headline, tagline, logo_path").eq("tenant_id", tenant.id).maybeSingle(),
    supabase.from("offers").select(OFFER_COLUMNS).eq("tenant_id", tenant.id).eq("active", true).eq("link_only", false).in("kind", PERIODS).gt("price_cents", 0).order("created_at").order("kind"),
    supabase.from("custom_domains").select("hostname, verified, dns_ok, records, checked_at").eq("tenant_id", tenant.id).maybeSingle(),
    supabase.from("tenants").select("reminders_enabled").eq("id", tenant.id).maybeSingle(),
    sampleContext(tenant, email, locale).then((c) => samplePreviews(locale, c)),
    subscribeUrl({ tenantId: tenant.id, name: tenant.name, slug: tenant.slug }, locale),
  ]);
  const b = { ...BRAND_DEFAULT, ...((brand as Partial<Brand> | null) ?? {}) } as Brand;
  return (
    <>
      <div className="row between">
        <div className="stack" style={{ gap: 6 }}>
          <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.brand")}</h1>
          <p className="lead">{t("brand.lead")}</p>
        </div>
        <div className="row">
          <Link className="ghost" href={`/${locale}/reader?step=offers`}>{t("walk.open")}</Link>
          <a className="ghost" href={`/${locale}/s/${tenant.slug}`} target="_blank" rel="noopener">{t("brand.open")}</a>
        </div>
      </div>
      <BrandStudio
        initial={b}
        name={tenant.name}
        logo={logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, b.logo_path)}
        offers={(offers ?? []) as Offer[]}
        canEdit={canEditOffers(role)}
        aiReady={aiConfigured()}
      />
      <DonationCard tenantId={tenant.id} page={page} canEdit={canEditOffers(role)} locale={locale} />
      <MailPreviews mails={mails} from={tenant.name} to={email} canSend={canEditOffers(role)} ready={emailConfigured()} remindersOn={(settings as { reminders_enabled: boolean } | null)?.reminders_enabled ?? true} />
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
