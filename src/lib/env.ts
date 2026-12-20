import { z } from "zod";

// Variables d'environnement vérifiées au démarrage (SEC-08). Seules les variables NEXT_PUBLIC_ partent au navigateur.
const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  NEXT_PUBLIC_SITE_URL: z.string().url(),
});

let cached: z.infer<typeof schema> | null = null;
export function env() {
  if (cached) return cached;
  const parsed = schema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  });
  if (!parsed.success) {
    throw new Error("Missing or invalid environment variables: " + parsed.error.issues.map((i) => i.path.join(".")).join(", "));
  }
  if (process.env.NODE_ENV === "production" && !parsed.data.NEXT_PUBLIC_SITE_URL.startsWith("https://")) {
    throw new Error("NEXT_PUBLIC_SITE_URL must use https in production");
  }
  cached = parsed.data;
  return cached;
}
