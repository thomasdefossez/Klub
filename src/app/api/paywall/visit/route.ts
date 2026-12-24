import { countApiCall } from "@/lib/api-usage";
import { CORS, json, siteByKey } from "@/lib/paywall";
import { paywallSettings } from "@/lib/paywall-config";
import { visit } from "@/lib/paywall-visit";

// POST /api/paywall/visit { site, visitor?, page, ref? } : un visiteur sans abonnement peut-il lire cet article ?
// Rien n'est enregistré : le compteur est dans le cookie signé que renvoie la réponse.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; visitor?: unknown; page?: unknown; ref?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "me");
  return json(visit(site.tenantId, await paywallSettings(site.tenantId), body!));
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
