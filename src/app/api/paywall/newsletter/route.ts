import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { cleanPage } from "@/lib/activity";
import { countApiCall } from "@/lib/api-usage";
import { CORS, json, normEmail, siteByKey } from "@/lib/paywall";
import { paywallSettings } from "@/lib/paywall-config";
import { visitAfterSignup } from "@/lib/paywall-visit";
import { adminClient } from "@/lib/supabase/admin";

// Garde-fou contre le remplissage automatique : au-delà, plus aucune adresse n'est enregistrée pendant l'heure.
const MAX_PER_HOUR = 1000;

// POST /api/paywall/newsletter { site, email, lang, page, visitor? } : inscrit à l'infolettre du média et ouvre l'article.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; email?: unknown; lang?: unknown; page?: unknown; visitor?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "me");
  const rules = await paywallSettings(site.tenantId);
  if (rules.mode !== "newsletter") return json({ error: "off" }, 409);
  const email = normEmail(body?.email);
  if (!email) return json({ error: "invalid_email" }, 400);

  const db = adminClient();
  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count, error: failed } = await db.from("newsletter_signups").select("email", { count: "exact", head: true }).eq("tenant_id", site.tenantId).gte("consented_at", since);
  if (failed) return json({ error: "unavailable" }, 503);
  if ((count ?? 0) >= MAX_PER_HOUR) return json({ error: "too_many" }, 429);
  const l = typeof body?.lang === "string" ? body.lang.slice(0, 2).toLowerCase() : "";
  const t = await getTranslations({ locale: isLocale(l) ? l : defaultLocale, namespace: "pw" });
  const row = { tenant_id: site.tenantId, email, consent_text: t("nlConsent", { brand: site.name }).slice(0, 500), consented_at: new Date().toISOString(), page: cleanPage(body?.page) };
  const { error } = await db.from("newsletter_signups").upsert(row as never, { onConflict: "tenant_id,email" });
  if (error) {
    console.error("newsletter signup", error.code);
    return json({ error: "unavailable" }, 503);
  }
  // Même réponse que l'adresse soit nouvelle ou déjà inscrite.
  return json(visitAfterSignup(site.tenantId, rules, body!));
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
