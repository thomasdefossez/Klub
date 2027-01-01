import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { canEditOffers, requireTenant } from "@/lib/dal";
import { subscribeUrl } from "@/lib/paywall-config";
import { DonationCard } from "@/components/DonationCard";

/** Le don, réglé comme une offre : depuis l'onglet Offres, sur sa propre page. */
export default async function DonationPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  const [t, page] = await Promise.all([getTranslations({ locale }), subscribeUrl({ tenantId: tenant.id, name: tenant.name, slug: tenant.slug }, locale)]);
  return (
    <>
      <div><Link className="ghost" href={`/${locale}/app/offers`}>{t("offers.back")}</Link></div>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("donate.title")}</h1>
        <p className="lead">{t("donate.lead")}</p>
      </div>
      <DonationCard tenantId={tenant.id} page={page} canEdit={canEditOffers(role)} locale={locale} />
    </>
  );
}
