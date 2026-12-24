import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { canEditOffers, requireTenant } from "@/lib/dal";
import { hasOption } from "@/lib/options";
import { createClient } from "@/lib/supabase/server";
import { OffersForm } from "@/components/OffersForm";

export default async function Offers({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  const t = await getTranslations({ locale });
  const supabase = await createClient();
  const [{ data }, print] = await Promise.all([supabase.from("offers").select("kind, price_cents, active, print").eq("tenant_id", tenant.id), hasOption(tenant.id, "print")]);
  return (
    <>
      <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.offers")}</h1>
      <OffersForm offers={data ?? []} submitLabel={t("common.save")} canEdit={canEditOffers(role)} print={print} />
    </>
  );
}
