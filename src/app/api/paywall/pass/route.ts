import { countApiCall } from "@/lib/api-usage";
import { CORS, TOKEN_DAYS, json, passToken, siteByKey } from "@/lib/paywall";

// POST /api/paywall/pass { site, ticket } : le lecteur arrive de la page de son pass. Son billet, valable une fois et chez ce média
// seulement, donne un jeton de lecture. Le site du média ne reçoit ni son e-mail ni un numéro connu des autres médias.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; ticket?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "verify");
  const token = await passToken(site.tenantId, body?.ticket);
  return token ? json({ token, days: TOKEN_DAYS }) : json({ error: "bad_ticket" }, 400);
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
