import "server-only";
import { z } from "zod";

// Secrets serveur (SEC-01) : jamais préfixés NEXT_PUBLIC_, lus seulement côté serveur, vérifiés à l'usage.
const schema = z.object({
  STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk)_(test|live)_/),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_"),
  SUPABASE_SECRET_KEY: z.string().min(20),
});
export type ServerEnv = z.infer<typeof schema>;

export function serverEnv<K extends keyof ServerEnv>(key: K): ServerEnv[K] {
  const parsed = schema.shape[key].safeParse(process.env[key]);
  if (!parsed.success) throw new Error(`Missing or invalid server variable: ${key}`);
  return parsed.data as ServerEnv[K];
}

// Noms des variables manquantes ou mal formées (jamais leur valeur), pour le diagnostic.
export const missingServerVars = () =>
  (Object.keys(schema.shape) as (keyof ServerEnv)[]).filter((k) => !schema.shape[k].safeParse(process.env[k]).success);
/** Clé Stripe réelle ou de test. Tout ce qui vient de l'autre mode (comptes, prix, événements) est inutilisable avec elle. */
export const stripeLive = () => /^(sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY ?? "");
export const stripeConfigured = () => missingServerVars().length === 0;
