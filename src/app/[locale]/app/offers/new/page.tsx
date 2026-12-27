import { OfferEditor } from "@/components/OfferEditor";

export default async function NewOffer({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ from?: string | string[] }> }) {
  const { from } = await searchParams;
  return <OfferEditor locale={(await params).locale} from={typeof from === "string" ? from : undefined} />;
}
