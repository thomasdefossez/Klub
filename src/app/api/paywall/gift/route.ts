import { getTranslations } from "next-intl/server";
import { defaultLocale, intlLocale, isLocale } from "@/i18n/routing";
import { countApiCall } from "@/lib/api-usage";
import { createGift } from "@/lib/gifts";
import { CORS, accessFor, json, siteByKey } from "@/lib/paywall";

// POST /api/paywall/gift { site, token, page, lang } : un abonné en cours offre l'article qu'il lit.
// Klubo n'envoie rien à l'ami : l'abonné transmet le lien lui-même. Un lecteur d'établissement ne peut pas offrir.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; token?: unknown; page?: unknown; lang?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "me");
  const a = await accessFor(site.tenantId, body?.token);
  if (!a.access || !a.subscriberId) return json({ error: "forbidden" }, 403);
  const g = await createGift(site.tenantId, a.subscriberId, body?.page);
  if (g.state === "off") return json({ error: "off" }, 409);

  const l = typeof body?.lang === "string" ? body.lang.slice(0, 2).toLowerCase() : "";
  const locale = isLocale(l) ? l : defaultLocale;
  const t = await getTranslations({ locale, namespace: "pw" });
  if (g.state === "limit") return json({ error: "limit", text: t("giftLimit", { n: g.per_month }) }, 429);
  const date = new Intl.DateTimeFormat(intlLocale[locale], { day: "numeric", month: "long", timeZone: "Europe/Paris" }).format(new Date(g.expires_at));
  return json({ gift: g.id, text: t("giftReady", { date, n: g.seats }), left: t("giftLeft", { n: g.remaining }) });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
