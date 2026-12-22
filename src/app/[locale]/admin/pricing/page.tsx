import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { getNextPricing, requireEditor } from "@/lib/editor";
import { getPricing } from "@/lib/pricing-server";
import { PricingForm } from "@/components/PricingForm";

export default async function PricingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireEditor(locale);
  const [current, next] = await Promise.all([getPricing(), getNextPricing()]);
  const from = next && new Date(`${next.from}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }).replace(/^1 /, "1er ");
  return (
    <>
      <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>Tes tarifs</h1>
      {from && <p className="msg">Une nouvelle grille est enregistrée. Elle s&apos;appliquera le {from} ; tu peux encore la modifier.</p>}
      <PricingForm locale={locale} initial={next?.pricing ?? current} />
      <p className="note">Un changement de tarif s&apos;applique à partir du mois suivant, jamais sur le mois en cours.</p>
    </>
  );
}
