import "server-only";
import { seenSince, type InstallSeen } from "@/lib/install";
import { adminClient } from "@/lib/supabase/admin";

/** Le site du média a-t-il déjà appelé Klubo ? L'aperçu n'appelle jamais « config » ni « access ». `null` : base muette. */
export async function installSeen(tenantId: string, secretCreatedAt: string | null): Promise<InstallSeen | null> {
  const last = (endpoint: "config" | "access") =>
    adminClient().from("api_usage").select("last_at").eq("tenant_id", tenantId).eq("endpoint", endpoint).order("day", { ascending: false }).limit(1).maybeSingle();
  const [script, server] = await Promise.all([last("config"), last("access")]);
  const failed = script.error ?? server.error;
  if (failed) {
    console.error("install seen", failed.code);
    return null;
  }
  const at = (row: unknown) => (row as { last_at: string } | null)?.last_at ?? null;
  return { script: at(script.data), server: seenSince(at(server.data), secretCreatedAt) };
}
