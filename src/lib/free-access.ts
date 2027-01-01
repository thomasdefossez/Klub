import "server-only";
import { adminClient } from "@/lib/supabase/admin";

/** Passage quotidien : ferme les accès offerts dont le dernier jour est passé. */
export async function endFreeAccess() {
  const { error } = await adminClient().rpc("end_free_access" as never);
  if (error) console.error("free access end", error.code);
}
