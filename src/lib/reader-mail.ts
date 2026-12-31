import "server-only";
import { randomUUID } from "node:crypto";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { emailConfigured, sendEmail } from "@/lib/email";
import { cancelMail, mailDay, mailMoney, mailTexts, renderMail, type MailContent } from "@/lib/mail-content";
import type { Site } from "@/lib/paywall";
import type { Reader } from "@/lib/reader-account";
import { PER, type Period } from "@/lib/offers";
import type { Stay } from "@/lib/retention-rules";
import { adminClient } from "@/lib/supabase/admin";

// Confirmations écrites de ce que le lecteur décide dans son espace abonné.

export type MailContext = { site: Site; reader: Pick<Reader, "id" | "email">; locale: Locale; urls: { absolute: string } };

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
  await sendReaderEmail(c, "plan_changed", accountMail(t, c, t("switched.subject", { brand }), t("switched.title"), [
    how === "month" ? t("switched.month", { brand, date, price }) : "paid" in how ? t("switched.year", { brand, date, amount: mailMoney(c.locale, how.paid), price }) : t(`switched.paypal.${how.later}`, { brand, date, price }),
  ]));
}

type Accepted = { kind: "month"; next: number } | { kind: "pause"; from: number; until: number } | { kind: "cheaper"; on: number; cents: number; period: Period };
/** Confirmation écrite du geste accepté à la place d'une résiliation : dates et prix de la suite. `cents` : prix payé à la reprise. */
export async function sendStayEmail(c: MailContext, s: Accepted, cents: number | null) {
  const all = await getTranslations({ locale: c.locale });
  const t = await mailTexts(c.locale);
  const day = (x: number) => mailDay(c.locale).format(new Date(x * 1000));
  const brand = c.site.name;
  const kind: Stay["kind"] = s.kind;
  const text = s.kind === "month" ? t("stay.month", { brand, date: day(s.next) })
    : s.kind === "pause" ? t("stay.pause", { brand, from: day(s.from), until: day(s.until) })
    : t("stay.cheaper", { brand, date: day(s.on), price: `${mailMoney(c.locale, s.cents)} ${all(PER[s.period])}` });
  await sendReaderEmail(c, "plan_changed", accountMail(t, c, t(`stay.${kind}Subject`, { brand }), t(`stay.${kind}Title`), [
    text, ...(s.kind !== "cheaper" && cents !== null ? [t("stay.price", { price: mailMoney(c.locale, cents) })] : []), t("stay.free"),
  ]));
}

/** Une semaine avant la reprise : personne ne doit être débité par surprise après une pause. */
export async function sendPauseReminder(c: MailContext, until: Date, cents: number | null): Promise<boolean> {
  const t = await mailTexts(c.locale);
  const brand = c.site.name;
  return sendReaderEmail(c, "plan_changed", accountMail(t, c, t("stay.soonSubject", { brand }), t("stay.soonTitle"), [
    t("stay.soon", { brand, date: mailDay(c.locale).format(until) }), ...(cents === null ? [] : [t("stay.price", { price: mailMoney(c.locale, cents) })]), t("stay.free"),
  ]));
}

/** E-mail dont le bouton mène à l'espace abonné. */
const accountMail = (t: Awaited<ReturnType<typeof mailTexts>>, c: MailContext, subject: string, title: string, paragraphs: string[]): MailContent =>
  ({ subject, title, paragraphs, cta: { label: t("cancelled.cta"), url: c.urls.absolute }, footer: t("footer", { brand: c.site.name }) });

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
