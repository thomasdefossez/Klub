import { isLocale, defaultLocale } from "@/i18n/routing";
import { countApiCall } from "@/lib/api-usage";
import { CORS, json, normEmail, siteByKey } from "@/lib/paywall";
import { emailConfigured } from "@/lib/email";
import { sendReaderCode } from "@/lib/reader-code";

// POST /api/paywall/code { site, email, lang } : envoie un code à 6 chiffres si l'email a un abonnement, ou finit comme celui d'une institution abonnée.
// Réponse identique dans tous les cas (on ne révèle pas qui est abonné), sauf limite de débit.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; email?: unknown; lang?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "code");
  if (!emailConfigured()) return json({ error: "unavailable" }, 503);
  const email = normEmail(body?.email);
  if (!email) return json({ error: "invalid_email" }, 400);
  const l = typeof body?.lang === "string" ? body.lang.slice(0, 2).toLowerCase() : "";
  const r = await sendReaderCode(site, email, isLocale(l) ? l : defaultLocale, true);
  if (r === "too_many") return json({ error: "too_many" }, 429);
  if (r === "unavailable") return json({ error: "unavailable" }, 503);
  return json({ ok: true });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
