import { countApiCall } from "@/lib/api-usage";
import { CORS, accessFor, json, siteByKey } from "@/lib/paywall";

// L'activité du lecteur passe par /api/paywall/track, seulement s'il l'a acceptée.
// POST /api/paywall/me { site, token, read? } : pour l'affichage du bandeau seulement. Le vrai verrou est /api/paywall/access.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; token?: unknown; read?: unknown; page?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "me");
  // read : page d'article, compte une lecture de l'établissement (`page` : paywall.js encore en cache chez le lecteur)
  const a = await accessFor(site.tenantId, body?.token, !!(body?.read || body?.page));
  return json({ access: a.access, loggedIn: !("reason" in a), institution: a.institution, pass: a.plan === "pass" || undefined });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
