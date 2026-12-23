import "server-only";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { createCode, type Site } from "@/lib/paywall";
import { codeEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { adminClient } from "@/lib/supabase/admin";
import { BRAND_DEFAULT, HEX } from "@/lib/brand";

// Envoi du code de connexion d'un abonné, partagé par le paywall et l'espace abonné.
// « sent » ne dit pas si l'email est abonné : l'appelant doit afficher le même message dans tous les cas.
export async function sendReaderCode(site: Site, email: string, locale: Locale): Promise<"sent" | "too_many" | "unavailable"> {
  if (!emailConfigured()) return "unavailable";
  const r = await createCode(site, email);
  if (!r.ok) return "too_many";
  if (!r.code) return "sent";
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
    console.error("reader code email failed", e instanceof Error ? e.message : "unknown");
    return "unavailable";
  }
  return "sent";
}
