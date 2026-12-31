import "server-only";
import { launchSteps } from "@/lib/launch-rules";
import { PERIODS } from "@/lib/offers";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/** Étapes restantes avant le lancement, relues à chaque affichage : rien à cocher à la main, rien d'enregistré. */
export async function launchList(tenant: { id: string; kind: string }, known: { payment: boolean; page: boolean }) {
  const supabase = await createClient();
  const [sold, offer, paywall] = await Promise.all([
    supabase.from("subscribers").select("id").eq("tenant_id", tenant.id).eq("source", "checkout").limit(1),
    supabase.from("offers").select("id").eq("tenant_id", tenant.id).eq("active", true).eq("link_only", false).in("kind", PERIODS).gt("price_cents", 0).limit(1),
    // Compteur réservé au serveur ; l'aperçu de Klubo n'appelle jamais « config », seul le site du média le fait
    adminClient().from("api_usage").select("day").eq("tenant_id", tenant.id).eq("endpoint", "config").limit(1),
  ]);
  const failed = sold.error ?? offer.error ?? paywall.error;
  if (failed) {
    console.error("launch list", failed.code); // mieux vaut pas de liste qu'une case décochée à tort
    return null;
  }
  return launchSteps(tenant.kind, { ...known, sold: sold.data!.length > 0, offer: offer.data!.length > 0, paywall: paywall.data!.length > 0 });
}
