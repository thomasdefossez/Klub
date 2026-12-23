import { countApiCall } from "@/lib/api-usage";
import { CORS, accessFor, json, siteByKey } from "@/lib/paywall";

// POST /api/paywall/me { site, token } : pour l'affichage du bandeau seulement. Le vrai verrou est /api/paywall/access.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; token?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "me");
  const a = await accessFor(site.tenantId, body?.token);
  return json({ access: a.access, loggedIn: !("reason" in a) });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
