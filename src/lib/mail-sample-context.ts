import "server-only";
import type { Locale } from "@/i18n/routing";
import type { Tenant } from "@/lib/dal";
import type { SampleContext } from "@/lib/mail-samples";
import { PERIODS, type Offer } from "@/lib/offers";
import { subscribeUrl } from "@/lib/paywall-config";
import { createClient } from "@/lib/supabase/server";

/** Marque enregistrée, page et première formule en vente du média, lues avec les droits de la personne connectée. */
export async function sampleContext(tenant: Tenant, email: string, locale: Locale): Promise<SampleContext> {
  const supabase = await createClient();
  const [{ data: brand }, { data: offer }, page] = await Promise.all([
    supabase.from("brand_settings").select("primary_color, logo_path").eq("tenant_id", tenant.id).maybeSingle(),
    supabase.from("offers").select("name, kind, price_cents").eq("tenant_id", tenant.id).eq("active", true).eq("link_only", false).in("kind", PERIODS).gt("price_cents", 0).order("created_at").order("kind").limit(1).maybeSingle(),
    subscribeUrl({ tenantId: tenant.id, name: tenant.name, slug: tenant.slug }, locale),
  ]);
  return { brand: { name: tenant.name, ...(brand as { primary_color: string; logo_path: string | null } | null) }, page, email, offer: (offer as Pick<Offer, "name" | "kind" | "price_cents"> | null) ?? undefined };
}
