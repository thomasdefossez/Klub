import "server-only";
import { createClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { serverEnv } from "@/lib/server-env";

// Client « serveur de confiance » : contourne la RLS. Réservé aux webhooks signés et aux lectures publiques
// strictement filtrées (page d'abonnement). Ne jamais l'utiliser avec un identifiant venu du navigateur sans contrôle.
let admin: ReturnType<typeof createClient> | undefined;
export function adminClient() {
  admin ??= createClient(env().NEXT_PUBLIC_SUPABASE_URL, serverEnv("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return admin;
}
