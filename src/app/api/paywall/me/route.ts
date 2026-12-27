import { countApiCall } from "@/lib/api-usage";
import { cleanPage, cleanSource, recordLater } from "@/lib/activity";
import { CORS, accessFor, json, siteByKey } from "@/lib/paywall";

// POST /api/paywall/me { site, token, page?, ref? } : pour l'affichage du bandeau seulement. Le vrai verrou est /api/paywall/access.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; token?: unknown; page?: unknown; ref?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "me");
  // Lecteur reconnu sur un article réservé : article lu s'il a accès, paywall affiché sinon.
  const page = cleanPage(body?.page);
  const a = await accessFor(site.tenantId, body?.token, !!page);
  if (page && a.subscriberId) recordLater(site.tenantId, a.subscriberId, { type: a.access ? "article_view" : "paywall_view", page, source: cleanSource(body?.ref) });
  return json({ access: a.access, loggedIn: !("reason" in a), institution: a.institution });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
