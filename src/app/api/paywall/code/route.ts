import { getTranslations } from "next-intl/server";
import { isLocale, defaultLocale } from "@/i18n/routing";
import { countApiCall } from "@/lib/api-usage";
import { CORS, createCode, json, normEmail, siteByKey } from "@/lib/paywall";
import { codeEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { adminClient } from "@/lib/supabase/admin";
import { BRAND_DEFAULT, HEX } from "@/lib/brand";

// POST /api/paywall/code { site, email, lang } : envoie un code à 6 chiffres si l'email a un abonnement.
// Réponse identique dans tous les cas (on ne révèle pas qui est abonné), sauf limite de débit.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; email?: unknown; lang?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "code");
  if (!emailConfigured()) return json({ error: "unavailable" }, 503);
  const email = normEmail(body?.email);
  if (!email) return json({ error: "invalid_email" }, 400);
  const r = await createCode(site, email);
  if (!r.ok) return json({ error: "too_many" }, 429);
  if (r.code) {
    const l = typeof body?.lang === "string" ? body.lang.slice(0, 2).toLowerCase() : "";
    const locale = isLocale(l) ? l : defaultLocale;
    const t = await getTranslations({ locale, namespace: "pw" });
    const { data } = await adminClient().from("brand_settings").select("primary_color").eq("tenant_id", site.tenantId).maybeSingle();
    const color = (data as { primary_color: string } | null)?.primary_color;
    const intro = t("mailIntro", { brand: site.name });
    const outro = t("mailOutro");
    try {
      await sendEmail({
        to: email,
        fromName: site.name,
        subject: t("mailSubject", { code: r.code, brand: site.name }),
        text: `${intro}\n\n${r.code}\n\n${outro}`,
        html: codeEmailHtml(site.name, intro, r.code, outro, color && HEX.test(color) ? color : BRAND_DEFAULT.primary_color),
      });
    } catch (e) {
      console.error("paywall code email failed", e instanceof Error ? e.message : "unknown");
      return json({ error: "unavailable" }, 503);
    }
  }
  return json({ ok: true });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
