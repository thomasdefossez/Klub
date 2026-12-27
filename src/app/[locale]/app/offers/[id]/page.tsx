import { OfferEditor } from "@/components/OfferEditor";

export default async function EditOffer({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  return <OfferEditor locale={locale} id={id} />;
}
