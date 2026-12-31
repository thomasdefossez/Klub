import "server-only";
import { randomUUID } from "node:crypto";
import { getTranslations } from "next-intl/server";
import { intlLocale, type Locale } from "@/i18n/routing";
import { BRAND_DEFAULT, HEX, logoUrl } from "@/lib/brand";
import { brandEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { env } from "@/lib/env";
import type { Site } from "@/lib/paywall";
import type { Reader } from "@/lib/reader-account";
import { PER, type Period } from "@/lib/offers";
import type { Stay } from "@/lib/retention-rules";
import { adminClient } from "@/lib/supabase/admin";

// Confirmations écrites de ce que le lecteur décide dans son espace abonné.

export type MailContext = { site: Site; reader: Pick<Reader, "id" | "email">; locale: Locale; urls: { absolute: string } };
const dayIn = (l: Locale) => new Intl.DateTimeFormat(intlLocale[l], { dateStyle: "long", timeZone: "Europe/Paris" });

/** Confirmation écrite de la résiliation, avec la date de fin. */
export async function sendCancelEmail(c: MailContext, until: number | null): Promise<boolean> {
  const t = await getTranslations({ locale: c.locale, namespace: "mail" });
  const fmt = dayIn(c.locale);
  const brand = c.site.name;
  return sendReaderEmail(c, "cancel_confirmed", t("cancelled.subject", { brand }), t("cancelled.title"), [
    t("cancelled.body", { brand, date: fmt.format(new Date()) }),
    until ? t("cancelled.until", { date: fmt.format(new Date(until * 1000)) }) : t("cancelled.now"),
  ]);
}

/** Confirmation écrite du changement de formule. `paid` : montant débité aujourd'hui pour l'annuel ; `later` : à venir (PayPal, Stancer). */
export async function sendSwitchEmail(c: MailContext, priceCents: number, on: Date, how: { paid: number } | "month" | { later: "month" | "year" }) {
  const t = await getTranslations({ locale: c.locale, namespace: "mail" });
  const brand = c.site.name;
  const money = (cents: number) => new Intl.NumberFormat(intlLocale[c.locale], { style: "currency", currency: "EUR" }).format(cents / 100);
  const date = dayIn(c.locale).format(on);
  const price = money(priceCents);
  await sendReaderEmail(c, "plan_changed", t("switched.subject", { brand }), t("switched.title"), [
    how === "month" ? t("switched.month", { brand, date, price }) : "paid" in how ? t("switched.year", { brand, date, amount: money(how.paid), price }) : t(`switched.paypal.${how.later}`, { brand, date, price }),
  ]);
}

type Accepted = { kind: "month"; next: number } | { kind: "pause"; from: number; until: number } | { kind: "cheaper"; on: number; cents: number; period: Period };
/** Confirmation écrite du geste accepté à la place d'une résiliation : dates et prix de la suite. `cents` : prix payé à la reprise. */
export async function sendStayEmail(c: MailContext, s: Accepted, cents: number | null) {
  const all = await getTranslations({ locale: c.locale });
  const t = await getTranslations({ locale: c.locale, namespace: "mail" });
  const fmt = dayIn(c.locale);
  const day = (x: number) => fmt.format(new Date(x * 1000));
  const money = (x: number) => new Intl.NumberFormat(intlLocale[c.locale], { style: "currency", currency: "EUR" }).format(x / 100);
  const brand = c.site.name;
  const kind: Stay["kind"] = s.kind;
  const text = s.kind === "month" ? t("stay.month", { brand, date: day(s.next) })
    : s.kind === "pause" ? t("stay.pause", { brand, from: day(s.from), until: day(s.until) })
    : t("stay.cheaper", { brand, date: day(s.on), price: `${money(s.cents)} ${all(PER[s.period])}` });
  await sendReaderEmail(c, "plan_changed", t(`stay.${kind}Subject`, { brand }), t(`stay.${kind}Title`), [
    text, ...(s.kind !== "cheaper" && cents !== null ? [t("stay.price", { price: money(cents) })] : []), t("stay.free"),
  ]);
}

/** Une semaine avant la reprise : personne ne doit être débité par surprise après une pause. */
export async function sendPauseReminder(c: MailContext, until: Date, cents: number | null): Promise<boolean> {
  const t = await getTranslations({ locale: c.locale, namespace: "mail" });
  const brand = c.site.name;
  const price = cents === null ? null : new Intl.NumberFormat(intlLocale[c.locale], { style: "currency", currency: "EUR" }).format(cents / 100);
  return sendReaderEmail(c, "plan_changed", t("stay.soonSubject", { brand }), t("stay.soonTitle"), [
    t("stay.soon", { brand, date: dayIn(c.locale).format(until) }), ...(price ? [t("stay.price", { price })] : []), t("stay.free"),
  ]);
}

/** Email aux couleurs du client. Un échec d'envoi n'annule pas l'action du lecteur. */
async function sendReaderEmail(c: MailContext, kind: "cancel_confirmed" | "plan_changed", subject: string, title: string, paragraphs: string[]): Promise<boolean> {
  if (!emailConfigured() || c.reader.email.endsWith("@example.com")) return false;
  const id = randomUUID();
  try {
    const { data } = await adminClient().from("brand_settings").select("primary_color, logo_path").eq("tenant_id", c.site.tenantId).maybeSingle();
    const b = data as { primary_color: string; logo_path: string | null } | null;
    const t = await getTranslations({ locale: c.locale, namespace: "mail" });
    const brand = c.site.name;
    const cta = { label: t("cancelled.cta"), url: c.urls.absolute };
    const footer = t("footer", { brand });
    // Notée sur la fiche de l'abonné. Si la note échoue, la confirmation part quand même.
    const { error } = await adminClient().from("subscriber_emails").insert({ id, tenant_id: c.site.tenantId, subscriber_id: c.reader.id, kind, ref: id } as never);
    if (error) console.error("reader email log", error.code);
    await sendEmail({
      id,
      to: c.reader.email,
      fromName: brand,
      subject,
      text: [title, "", ...paragraphs, "", `${cta.label} : ${cta.url}`, "", footer].join("\n"),
      html: brandEmailHtml({ brand, logo: logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, b?.logo_path ?? null), color: b?.primary_color && HEX.test(b.primary_color) ? b.primary_color : BRAND_DEFAULT.primary_color, title, paragraphs, cta, footer }),
    });
    return true;
  } catch (e) {
    await adminClient().from("subscriber_emails").delete().eq("id", id);
    console.error("reader email failed", e instanceof Error ? e.message : "unknown");
    return false;
  }
}
