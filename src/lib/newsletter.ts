import "server-only";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/** Nombre d'adresses recueillies par le média, vu par la personne connectée (RLS : 0 pour le rôle lecture seule). */
export async function newsletterCount(tenantId: string): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase.from("newsletter_signups").select("email", { count: "exact", head: true }).eq("tenant_id", tenantId);
  if (error) console.error("newsletter count", error.code);
  return count ?? 0;
}

/** Une adresse est effacée 3 ans après le dernier accord. */
export async function purgeNewsletter() {
  const limit = new Date();
  limit.setFullYear(limit.getFullYear() - 3);
  const { error } = await adminClient().from("newsletter_signups").delete().lt("consented_at", limit.toISOString());
  if (error) console.error("newsletter purge", error.code);
}
