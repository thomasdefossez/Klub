import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import { OfferForm } from "@/components/OfferForm";
import { isLocale } from "@/i18n/routing";
import { BRAND_DEFAULT, logoUrl, type Brand } from "@/lib/brand";
import { canEditOffers, requireTenant } from "@/lib/dal";
import { env } from "@/lib/env";
import { isPeriod, OFFER_COLUMNS, type Offer } from "@/lib/offers";
import { hasOption } from "@/lib/options";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

/** Écran de création (vide, ou copie de `from`) et de modification (`id`) d'une offre. */
export async function OfferEditor({ locale, id, from }: { locale: string; id?: string; from?: string }) {
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  const page = `/${locale}/app/offers`;
  if (!canEditOffers(role)) redirect(page);
  const t = await getTranslations({ locale });
  const supabase = await createClient();
  const wanted = uuidSchema.safeParse(id ?? from);
  const [{ data }, { data: look }, print, delivery] = await Promise.all([
    wanted.success ? supabase.from("offers").select(OFFER_COLUMNS).eq("id", wanted.data).eq("tenant_id", tenant.id).maybeSingle() : { data: null },
    supabase.from("brand_settings").select("primary_color, accent_color, bg_color, font, corners, headline, tagline, logo_path").eq("tenant_id", tenant.id).maybeSingle(),
    hasOption(tenant.id, "print"),
    hasOption(tenant.id, "delivery"),
  ]);
  const offer = data && isPeriod(data.kind) ? (data as Offer) : undefined;
  if (id && !offer) notFound();
  const brand = { ...BRAND_DEFAULT, ...((look as Partial<Brand> | null) ?? {}) } as Brand;
  return (
    <>
      <div><Link className="ghost" href={page}>{t("offers.back")}</Link></div>
      <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t(id ? "offers.editTitle" : "offers.newTitle")}</h1>
      <OfferForm id={id && offer!.id} from={offer} print={print} delivery={delivery} brand={brand} brandName={tenant.name} logo={logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, brand.logo_path)} />
    </>
  );
}
