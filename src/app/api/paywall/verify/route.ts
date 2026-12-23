import { countApiCall } from "@/lib/api-usage";
import { CORS, TOKEN_DAYS, accessFor, json, normEmail, siteByKey, verifyCode } from "@/lib/paywall";

// POST /api/paywall/verify { site, email, code } : échange un code valide contre un jeton de lecture (30 jours).
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; email?: unknown; code?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "verify");
  const email = normEmail(body?.email);
  if (!email) return json({ error: "bad_code" }, 400);
  const token = await verifyCode(site, email, body?.code);
  if (!token) return json({ error: "bad_code" }, 400);
  const a = await accessFor(site.tenantId, token);
  return json({ token, days: TOKEN_DAYS, access: a.access });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
