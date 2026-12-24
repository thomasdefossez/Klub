import "server-only";
import { createClient } from "@/lib/supabase/server";

// Demandes envoyées à l'équipe depuis l'assistant de l'espace abonné. Lues avec la session du membre : la RLS isole chaque média.
export type RequestStatus = "open" | "done";

/** Nombre de demandes à traiter, ou null si l'onglet n'a pas lieu d'être : ni assistant, ni ancienne demande. */
export async function openRequests(tenantId: string): Promise<number | null> {
  const supabase = await createClient();
  const all = () => supabase.from("support_requests").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  const [option, open, any] = await Promise.all([supabase.rpc("has_option", { p_tenant: tenantId, p_option: "assistant" }), all().eq("status", "open"), all()]);
  return option.data === true || any.count ? (open.count ?? 0) : null;
}
