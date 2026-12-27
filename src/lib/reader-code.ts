import "server-only";
import { after } from "next/server";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { createCode, type Site } from "@/lib/paywall";
import { codeEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { adminClient } from "@/lib/supabase/admin";
import { BRAND_DEFAULT, HEX } from "@/lib/brand";

// Envoi du code de connexion d'un abonné, partagé par le paywall et l'espace abonné.
// « sent » ne dit pas si l'email est abonné : l'appelant doit afficher le même message dans tous les cas.
// « unavailable » ne vient que de la configuration, jamais de l'envoi lui-même.
export async function sendReaderCode(site: Site, email: string, locale: Locale, institutions = false): Promise<"sent" | "too_many" | "unavailable"> {
  if (!emailConfigured()) return "unavailable";
  const r = await createCode(site, email, institutions);
  if (!r.ok) return "too_many";
  // L'e-mail part APRÈS la réponse : abonné ou non, la réponse arrive dans le même temps et avec le même résultat.
  // (Envoyé avant, il rendait la réponse plus lente pour un abonné, et un échec d'envoi ne touchait que les abonnés :
  // deux façons de savoir qui est abonné.)
  const code = r.code;
  if (code) after(() => mailCode(site, email, locale, code));
  return "sent";
}

async function mailCode(site: Site, email: string, locale: Locale, code: string) {
  try {
    const t = await getTranslations({ locale, namespace: "pw" });
    const { data } = await adminClient().from("brand_settings").select("primary_color").eq("tenant_id", site.tenantId).maybeSingle();
    const color = (data as { primary_color: string } | null)?.primary_color;
    const intro = t("mailIntro", { brand: site.name });
    const outro = t("mailOutro");
    await sendEmail({
      to: email,
      fromName: site.name,
      subject: t("mailSubject", { code, brand: site.name }),
      text: `${intro}\n\n${code}\n\n${outro}`,
      html: codeEmailHtml(site.name, intro, code, outro, color && HEX.test(color) ? color : BRAND_DEFAULT.primary_color),
    });
  } catch (e) {
    console.error("reader code email failed", e instanceof Error ? e.message : "unknown");
  }
}
