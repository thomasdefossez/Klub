import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { cleanPage } from "@/lib/activity";
import { countApiCall } from "@/lib/api-usage";
import { CORS, json, normEmail, siteByKey } from "@/lib/paywall";
import { paywallSettings } from "@/lib/paywall-config";
import { visitAfterSignup } from "@/lib/paywall-visit";
import { requestSignup } from "@/lib/newsletter";

// POST /api/paywall/newsletter { site, email, lang, page, visitor? } : demande l'inscription à l'infolettre du média et ouvre l'article.
// L'adresse n'entre dans la liste qu'après le clic dans l'e-mail de confirmation (src/lib/newsletter.ts).
// La réponse est toujours la même (adresse nouvelle, en attente, déjà inscrite ou plafond atteint) : elle ne dit rien sur la liste,
// et un robot qui remplit le formulaire ne bloque jamais la lecture des autres.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; email?: unknown; lang?: unknown; page?: unknown; visitor?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "me");
  const rules = await paywallSettings(site.tenantId);
  if (rules.mode !== "newsletter") return json({ error: "off" }, 409);
  const email = normEmail(body?.email);
  if (!email) return json({ error: "invalid_email" }, 400);

  const l = typeof body?.lang === "string" ? body.lang.slice(0, 2).toLowerCase() : "";
  const locale = isLocale(l) ? l : defaultLocale;
  const t = await getTranslations({ locale, namespace: "pw" });
  const outcome = await requestSignup(site, email, locale, t("nlConsent", { brand: site.name }).slice(0, 500), cleanPage(body?.page));
  if (outcome === "capped") console.warn("newsletter: hourly cap reached", site.slug);
  return json(visitAfterSignup(site.tenantId, rules, body!));
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
