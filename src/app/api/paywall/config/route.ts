import type { NextRequest } from "next/server";
import { isLocale, defaultLocale } from "@/i18n/routing";
import { countApiCall } from "@/lib/api-usage";
import { CORS, json, siteByKey } from "@/lib/paywall";
import { paywallConfig } from "@/lib/paywall-config";

// GET /api/paywall/config?site=pk_…&lang=fr : réglages publics du bandeau (aucune donnée personnelle).
export async function GET(req: NextRequest) {
  const site = await siteByKey(req.nextUrl.searchParams.get("site"));
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "config");
  const l = req.nextUrl.searchParams.get("lang")?.slice(0, 2).toLowerCase();
  const cfg = await paywallConfig(site, isLocale(l) ? l : defaultLocale);
  return json(cfg, 200, { ...CORS, "Cache-Control": "public, max-age=60" });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
