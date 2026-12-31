import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { cleanPage } from "@/lib/activity";
import { countApiCall } from "@/lib/api-usage";
import { openGift } from "@/lib/gifts";
import { requestSignup } from "@/lib/newsletter";
import { CORS, json, normEmail, siteByKey } from "@/lib/paywall";
import { visitorWithGift } from "@/lib/paywall-visit";

// POST /api/paywall/gift/open { site, gift, page } : le lien est-il encore bon ?
// POST /api/paywall/gift/open { site, gift, page, email, lang, visitor? } : l'ami laisse son e-mail et lit l'article.
// Son adresse n'entre dans l'infolettre qu'après le clic dans l'e-mail de confirmation (src/lib/newsletter.ts).
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; gift?: unknown; page?: unknown; email?: unknown; lang?: unknown; visitor?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "me");
  const asks = body?.email !== undefined;
  const email = asks ? normEmail(body?.email) : null;
  if (asks && !email) return json({ error: "invalid_email" }, 400);
  if (!(await openGift(site.tenantId, body?.gift, body?.page, email))) return json({ error: "gone" }, 410);
  if (!email) return json({ ok: true });

  const l = typeof body?.lang === "string" ? body.lang.slice(0, 2).toLowerCase() : "";
  const locale = isLocale(l) ? l : defaultLocale;
  const t = await getTranslations({ locale, namespace: "pw" });
  const outcome = await requestSignup(site, email, locale, t("nlConsent", { brand: site.name }).slice(0, 500), cleanPage(body?.page));
  if (outcome === "capped") console.warn("newsletter: hourly cap reached", site.slug);
  return json({ visitor: visitorWithGift(site.tenantId, body!) });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
