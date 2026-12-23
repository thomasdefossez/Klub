import "server-only";
import { after } from "next/server";
import { adminClient } from "@/lib/supabase/admin";

export type ApiEndpoint = "access" | "config" | "me" | "code" | "verify";

// Compte un appel API d'un client, une fois la réponse partie : ne ralentit pas l'appel et ne peut pas le faire échouer.
export function countApiCall(tenantId: string, endpoint: ApiEndpoint) {
  after(async () => {
    try {
      const { error } = await adminClient().rpc("count_api_call", { p_tenant: tenantId, p_endpoint: endpoint } as never);
      if (error) console.error("api usage", error.code);
    } catch {
      console.error("api usage", "unavailable");
    }
  });
}
