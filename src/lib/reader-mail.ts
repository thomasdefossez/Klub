import "server-only";
import { getTranslations } from "next-intl/server";
import { intlLocale, type Locale } from "@/i18n/routing";
import { BRAND_DEFAULT, HEX, logoUrl } from "@/lib/brand";
import { brandEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { env } from "@/lib/env";
import type { Site } from "@/lib/paywall";
import type { Reader } from "@/lib/reader-account";
import { adminClient } from "@/lib/supabase/admin";

// Confirmations écrites de ce que le lecteur décide dans son espace abonné.

export type MailContext = { site: Site; reader: Reader; locale: Locale; urls: { absolute: string } };
const dayIn = (l: Locale) => new Intl.DateTimeFormat(intlLocale[l], { dateStyle: "long", timeZone: "Europe/Paris" });

/** Confirmation écrite de la résiliation, avec la date de fin. */
export async function sendCancelEmail(c: MailContext, until: number | null): Promise<boolean> {
  const t = await getTranslations({ locale: c.locale, namespace: "mail" });
  const fmt = dayIn(c.locale);
  const brand = c.site.name;
  return sendReaderEmail(c, t("cancelled.subject", { brand }), t("cancelled.title"), [
    t("cancelled.body", { brand, date: fmt.format(new Date()) }),
    until ? t("cancelled.until", { date: fmt.format(new Date(until * 1000)) }) : t("cancelled.now"),
  ]);
}

/** Confirmation écrite du changement de formule. `paid` : montant débité aujourd'hui pour l'annuel ; `later` : à venir, accepté chez PayPal. */
export async function sendSwitchEmail(c: MailContext, priceCents: number, on: Date, how: { paid: number } | "month" | { later: "month" | "year" }) {
  const t = await getTranslations({ locale: c.locale, namespace: "mail" });
  const brand = c.site.name;
  const money = (cents: number) => new Intl.NumberFormat(intlLocale[c.locale], { style: "currency", currency: "EUR" }).format(cents / 100);
  const date = dayIn(c.locale).format(on);
  const price = money(priceCents);
  await sendReaderEmail(c, t("switched.subject", { brand }), t("switched.title"), [
    how === "month" ? t("switched.month", { brand, date, price }) : "paid" in how ? t("switched.year", { brand, date, amount: money(how.paid), price }) : t(`switched.paypal.${how.later}`, { brand, date, price }),
  ]);
}

/** Email aux couleurs du client. Un échec d'envoi n'annule pas l'action du lecteur. */
async function sendReaderEmail(c: MailContext, subject: string, title: string, paragraphs: string[]): Promise<boolean> {
  if (!emailConfigured() || c.reader.email.endsWith("@example.com")) return false;
  try {
    const { data } = await adminClient().from("brand_settings").select("primary_color, logo_path").eq("tenant_id", c.site.tenantId).maybeSingle();
    const b = data as { primary_color: string; logo_path: string | null } | null;
    const t = await getTranslations({ locale: c.locale, namespace: "mail" });
    const brand = c.site.name;
    const cta = { label: t("cancelled.cta"), url: c.urls.absolute };
    const footer = t("footer", { brand });
    await sendEmail({
      to: c.reader.email,
      fromName: brand,
      subject,
      text: [title, "", ...paragraphs, "", `${cta.label} : ${cta.url}`, "", footer].join("\n"),
      html: brandEmailHtml({ brand, logo: logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, b?.logo_path ?? null), color: b?.primary_color && HEX.test(b.primary_color) ? b.primary_color : BRAND_DEFAULT.primary_color, title, paragraphs, cta, footer }),
    });
    return true;
  } catch (e) {
    console.error("reader email failed", e instanceof Error ? e.message : "unknown");
    return false;
  }
}
