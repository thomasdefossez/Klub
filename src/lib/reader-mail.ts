import "server-only";
import { randomUUID } from "node:crypto";
import type { Locale } from "@/i18n/routing";
import { emailConfigured, sendEmail } from "@/lib/email";
import { cancelMail, mailDay, mailMoney, mailTexts, renderMail, type MailContent } from "@/lib/mail-content";
import type { Site } from "@/lib/paywall";
import type { Reader } from "@/lib/reader-account";
import { adminClient } from "@/lib/supabase/admin";

// Confirmations écrites de ce que le lecteur décide dans son espace abonné.

export type MailContext = { site: Site; reader: Reader; locale: Locale; urls: { absolute: string } };

/** Confirmation écrite de la résiliation, avec la date de fin. */
export async function sendCancelEmail(c: MailContext, until: number | null): Promise<boolean> {
  const t = await mailTexts(c.locale);
  const day = mailDay(c.locale);
  return sendReaderEmail(c, "cancel_confirmed", cancelMail(t, { brand: c.site.name, account: c.urls.absolute, on: day.format(new Date()), until: until ? day.format(new Date(until * 1000)) : null }));
}

/** Confirmation écrite du changement de formule. `paid` : montant débité aujourd'hui pour l'annuel ; `later` : à venir (PayPal, Stancer). */
export async function sendSwitchEmail(c: MailContext, priceCents: number, on: Date, how: { paid: number } | "month" | { later: "month" | "year" }) {
  const t = await mailTexts(c.locale);
  const brand = c.site.name;
  const date = mailDay(c.locale).format(on);
  const price = mailMoney(c.locale, priceCents);
  await sendReaderEmail(c, "plan_changed", {
    subject: t("switched.subject", { brand }),
    title: t("switched.title"),
    paragraphs: [how === "month" ? t("switched.month", { brand, date, price }) : "paid" in how ? t("switched.year", { brand, date, amount: mailMoney(c.locale, how.paid), price }) : t(`switched.paypal.${how.later}`, { brand, date, price })],
    cta: { label: t("cancelled.cta"), url: c.urls.absolute },
    footer: t("footer", { brand }),
  });
}

/** Email aux couleurs du client. Un échec d'envoi n'annule pas l'action du lecteur. */
async function sendReaderEmail(c: MailContext, kind: "cancel_confirmed" | "plan_changed", content: MailContent): Promise<boolean> {
  if (!emailConfigured() || c.reader.email.endsWith("@example.com")) return false;
  const id = randomUUID();
  try {
    const { data } = await adminClient().from("brand_settings").select("primary_color, logo_path").eq("tenant_id", c.site.tenantId).maybeSingle();
    const b = data as { primary_color: string; logo_path: string | null } | null;
    // Notée sur la fiche de l'abonné. Si la note échoue, la confirmation part quand même.
    const { error } = await adminClient().from("subscriber_emails").insert({ id, tenant_id: c.site.tenantId, subscriber_id: c.reader.id, kind, ref: id } as never);
    if (error) console.error("reader email log", error.code);
    await sendEmail({ id, to: c.reader.email, ...renderMail({ name: c.site.name, ...b }, content) });
    return true;
  } catch (e) {
    await adminClient().from("subscriber_emails").delete().eq("id", id);
    console.error("reader email failed", e instanceof Error ? e.message : "unknown");
    return false;
  }
}
