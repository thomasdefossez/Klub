import "server-only";
import type { Locale } from "@/i18n/routing";
import { cancelMail, donatedMail, endedMail, mailDay, mailMoney, mailTexts, offeredMail, paymentMail, receiptCancelledMail, renderMail, welcomeMail, type MailBrand } from "@/lib/mail-content";
import { SAMPLE_KINDS, withoutLinks, type MailPreview, type SampleKind } from "@/lib/mail-kinds";
import type { Offer } from "@/lib/offers";

// Exemples d'e-mails : le vrai contenu, avec une formule du média et des dates plausibles à la place d'un abonné.
export type SampleContext = { brand: MailBrand; page: string; email: string; offer?: Pick<Offer, "name" | "kind" | "price_cents"> };

export async function sampleMail(kind: SampleKind, locale: Locale, c: SampleContext) {
  const t = await mailTexts(locale);
  const brand = c.brand.name;
  const page = c.page;
  const content = () => {
    if (kind === "welcome") return welcomeMail(t, { brand, page, email: c.email, offer: c.offer ?? { name: null, kind: "month" } });
    if (kind === "donated") return donatedMail(t, { brand, page, amount: mailMoney(locale, 1000) });
    if (kind === "donatedReceipt") return donatedMail(t, { brand, page, amount: mailMoney(locale, 1000), receipt: `${new Date().getFullYear()}-0001` });
    if (kind === "receiptCancelled") return receiptCancelledMail(t, { brand, page, old: { year: new Date().getFullYear(), seq: 1 }, receipt: `${new Date().getFullYear()}-0002` });
    if (kind === "ended") return endedMail(t, { brand, page });
    if (kind === "offered") return offeredMail(t, { brand, page, email: c.email, until: mailDay(locale).format(Date.now() + 365 * 86400_000) });
    if (kind === "cancelled") {
      const day = mailDay(locale);
      const now = Date.now();
      return cancelMail(t, { brand, account: `${page}/account`, on: day.format(now), until: day.format(now + 21 * 86400_000) });
    }
    return paymentMail(t, { brand, page, amount: mailMoney(locale, c.offer?.price_cents ?? 799), reminder: kind !== "failed", step: kind === "failed" ? undefined : Number(kind.slice(-1)) });
  };
  return renderMail(c.brand, content());
}

export const samplePreviews = (locale: Locale, c: SampleContext): Promise<MailPreview[]> =>
  Promise.all(SAMPLE_KINDS.map(async (kind) => {
    const m = await sampleMail(kind, locale, c);
    return { kind, subject: m.subject, html: withoutLinks(m.html) };
  }));
