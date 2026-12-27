import "server-only";
import { hasOption } from "@/lib/options";
import { createClient } from "@/lib/supabase/server";

// Demandes envoyées à l'équipe depuis l'assistant de l'espace abonné. Lues avec la session du membre : la RLS isole chaque média.
export type RequestStatus = "open" | "done";

/** Nombre de demandes à traiter, ou null si le média n'a pas l'option « tickets » : rien ne s'affiche alors. */
export async function openRequests(tenantId: string): Promise<number | null> {
  if (!(await hasOption(tenantId, "tickets"))) return null;
  const supabase = await createClient();
  const { count } = await supabase.from("support_requests").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("status", "open");
  return count ?? 0;
}
