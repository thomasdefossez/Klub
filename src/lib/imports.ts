import "server-only";
import { adminClient } from "@/lib/supabase/admin";

/** Passage quotidien : ferme l'accès des personnes reprises d'un autre outil dont le dernier jour payé est passé. */
export async function endImports() {
  const { error } = await adminClient().rpc("end_imports" as never);
  if (error) console.error("imports end", error.code);
}
