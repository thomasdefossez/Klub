import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { DeliveryMap } from "@/components/DeliveryMap";
import { isLocale } from "@/i18n/routing";
import { requireTenant } from "@/lib/dal";
import { canDeliver, getCarriers, getDepot, getMapStops } from "@/lib/delivery";

export const maxDuration = 60; // calcul d'une longue tournée et de son trajet

/** Les tournées sur un plan : secteurs, ordre de passage, calcul du trajet. */
export default async function DeliveryMapPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ c?: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  if (!(await canDeliver(tenant.id, role))) notFound();
  const [t, all, stops, depot, { c }] = await Promise.all([getTranslations({ locale, namespace: "delivery" }), getCarriers(tenant.id), getMapStops(tenant.id), getDepot(tenant.id), searchParams]);
  const carriers = all.filter((x) => x.active).map(({ id, name }) => ({ id, name }));
  return (
    <>
      <div><Link className="ghost" href={`/${locale}/app/mailings/carriers`}>{t("all")}</Link></div>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("map.title")}</h1>
        <p className="hint">{t("map.lead")}</p>
      </div>
      {stops.length ? <DeliveryMap carriers={carriers} stops={stops} depot={depot} first={carriers.some((x) => x.id === c) ? c! : null} /> : <p className="box">{t("tourEmpty")}</p>}
    </>
  );
}
