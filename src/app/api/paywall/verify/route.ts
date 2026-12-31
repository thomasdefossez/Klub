import { countApiCall } from "@/lib/api-usage";
import { cleanPage, recordLater } from "@/lib/activity";
import { CORS, TOKEN_DAYS, accessFor, json, normEmail, siteByKey, verifyCode } from "@/lib/paywall";

// POST /api/paywall/verify { site, email, code, page?, consent? } : échange un code valide contre un jeton de lecture (30 jours).
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; email?: unknown; code?: unknown; page?: unknown; consent?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "verify");
  const email = normEmail(body?.email);
  if (!email) return json({ error: "bad_code" }, 400);
  const r = await verifyCode(site, email, body?.code);
  if (r === "full") return json({ error: "institution_full" }, 409);
  if (!r) return json({ error: "bad_code" }, 400);
  const a = await accessFor(site.tenantId, r.token);
  if (a.subscriberId) recordLater(site.tenantId, a.subscriberId, { type: "login", page: body?.consent === true ? cleanPage(body.page) : null });
  return json({ token: r.token, days: TOKEN_DAYS, access: a.access });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
