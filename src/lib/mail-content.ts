import "server-only";
import { getTranslations } from "next-intl/server";
import { BRAND_DEFAULT, HEX, logoUrl } from "@/lib/brand";
import { brandEmailHtml } from "@/lib/email";
import { env } from "@/lib/env";
import { isPeriod } from "@/lib/offers";
import { receiptNumber } from "@/lib/receipt-rules";
import { intlLocale, type Locale } from "@/i18n/routing";

// Contenu des e-mails aux abonnés. Les vrais envois et l'aperçu de « Ma page » passent tous par ici :
// l'aperçu montre donc exactement ce qui part.

export type MailContent = { subject: string; title: string; paragraphs: string[]; cta: { label: string; url: string }; footer: string };
export type MailBrand = { name: string; primary_color?: string | null; logo_path?: string | null };
type T = Awaited<ReturnType<typeof getTranslations<"mail">>>;

export const mailTexts = (locale: Locale): Promise<T> => getTranslations({ locale, namespace: "mail" });
export const mailMoney = (locale: Locale, cents: number, currency = "EUR") => new Intl.NumberFormat(intlLocale[locale], { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
export const mailDay = (locale: Locale) => new Intl.DateTimeFormat(intlLocale[locale], { dateStyle: "long", timeZone: "Europe/Paris" });

/** Mise en forme aux couleurs du média, prête pour sendEmail. */
export function renderMail(b: MailBrand, m: MailContent) {
  return {
    fromName: b.name,
    subject: m.subject,
    text: [m.title, "", ...m.paragraphs, "", `${m.cta.label} : ${m.cta.url}`, "", m.footer].join("\n"),
    html: brandEmailHtml({
      brand: b.name,
      logo: logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, b.logo_path ?? null),
      color: b.primary_color && HEX.test(b.primary_color) ? b.primary_color : BRAND_DEFAULT.primary_color,
      title: m.title,
      paragraphs: m.paragraphs,
      cta: m.cta,
      footer: m.footer,
    }),
  };
}

/** `page` : page d'abonnement du média, sans barre finale. */
export function welcomeMail(t: T, o: { brand: string; page: string; email: string; offer: { name: string | null; kind: string } | null | undefined }): MailContent {
  const kind = o.offer?.kind;
  const plan = o.offer?.name ?? (isPeriod(kind) ? t(`plan.${kind}`) : null);
  return {
    subject: t("welcome.subject", { brand: o.brand }),
    title: t("welcome.title"),
    paragraphs: [plan ? t("welcome.body", { plan, brand: o.brand }) : t("welcome.bodyNoPlan", { brand: o.brand }), t("welcome.login", { email: o.email })],
    cta: { label: t("welcome.cta"), url: `${o.page}/account` },
    footer: t("footer", { brand: o.brand }),
  };
}

/** Paiement refusé (`step` absent) ou rappel 1, 2, 3. */
export function paymentMail(t: T, o: { brand: string; page: string; amount: string; reminder: boolean; step?: number; paypal?: "late" | "cut"; payer?: { subscriber: string; payUrl?: string | null } }): MailContent {
  const { brand, amount } = o;
  let subject: string, title: string, paragraphs: string[];
  if (!o.reminder) {
    subject = t("failed.subject", { brand });
    title = t("failed.title");
    paragraphs = [t("failed.body", { amount, brand })];
  } else {
    const n = o.step === 1 || o.step === 2 ? o.step : 3;
    subject = t(`reminder.${n}.subject`, { brand });
    title = t(`reminder.${n}.title`);
    paragraphs = [t(`reminder.${n}.body`, { amount, brand }), t("reminder.paid")];
  }
  if (o.paypal === "late") paragraphs = [t("paypal.late", { amount, brand }), ...(o.reminder ? [t("reminder.paid")] : [])];
  if (o.paypal === "cut") {
    subject = t("paypal.cutSubject", { brand });
    title = t("paypal.cutTitle");
    paragraphs = [t("paypal.cut", { amount, brand })];
  }
  // Espace abonné : la nouvelle carte sert aussi aux prochaines échéances et relance la facture impayée.
  // Le payeur, lui, n'a pas cet espace : il règle la facture directement.
  if (o.payer) {
    const step = o.reminder ? "reminder.1" : "failed"; // les textes suivants parlent de « votre accès »
    subject = t(`${step}.subject`, { brand });
    title = t(`${step}.title`);
    paragraphs = [t("failed.beneficiary", { amount, name: o.payer.subscriber, brand })];
  }
  const payUrl = o.payer?.payUrl;
  return {
    subject,
    title,
    paragraphs,
    cta: { label: t(payUrl ? "failed.pay" : "failed.cta"), url: payUrl || `${o.page}/account` },
    footer: o.payer ? brand : t("footer", { brand }), // « votre abonnement » serait faux pour un payeur
  };
}

/** Accès offert par le média. `until` : dernier jour, absent s'il n'y en a pas. */
export function offeredMail(t: T, o: { brand: string; page: string; email: string; until: string | null }): MailContent {
  return {
    subject: t("offered.subject", { brand: o.brand }),
    title: t("offered.title"),
    paragraphs: [o.until ? t("offered.until", { brand: o.brand, date: o.until }) : t("offered.body", { brand: o.brand }), t("welcome.login", { email: o.email })],
    cta: { label: t("cancelled.cta"), url: `${o.page}/account` },
    footer: o.brand, // « votre abonnement » serait faux
  };
}

/** Merci après un don. Le reçu de paiement, lui, vient de Stripe. */
/** `receipt` : numéro du reçu fiscal joint, absent si le donateur n'en a pas demandé. */
export function donatedMail(t: T, o: { brand: string; page: string; amount: string; receipt?: string | null }): MailContent {
  return {
    subject: t("donated.subject", { brand: o.brand }),
    title: t("donated.title"),
    paragraphs: [t("donated.body", { amount: o.amount, brand: o.brand }), o.receipt ? t("donated.receipt", { number: o.receipt }) : t("donated.tax")],
    cta: { label: t("donated.cta"), url: o.page },
    footer: o.brand, // « votre abonnement » serait faux
  };
}

/** Don remboursé : le reçu `old` ne vaut plus rien. `receipt` : numéro de son remplaçant joint, si une partie du don a été gardée. */
export function receiptCancelledMail(t: T, o: { brand: string; page: string; old: { year: number; seq: number }; receipt: string | null }): MailContent {
  const number = receiptNumber(o.old);
  return {
    subject: t("receiptCancelled.subject", { number }),
    title: t("receiptCancelled.title"),
    paragraphs: [t("receiptCancelled.body", { number, brand: o.brand }), o.receipt ? t("receiptCancelled.replaced", { number: o.receipt }) : t("receiptCancelled.none")],
    cta: { label: t("donated.cta"), url: o.page },
    footer: o.brand,
  };
}

export function endedMail(t: T, o: { brand: string; page: string }): MailContent {
  return { subject: t("ended.subject", { brand: o.brand }), title: t("ended.title"), paragraphs: [t("ended.body", { brand: o.brand })], cta: { label: t("ended.cta"), url: o.page }, footer: t("footer", { brand: o.brand }) };
}

/** Confirmation de résiliation. `until` : fin de l'accès, absente si elle est immédiate. */
export function cancelMail(t: T, o: { brand: string; account: string; on: string; until: string | null }): MailContent {
  return {
    subject: t("cancelled.subject", { brand: o.brand }),
    title: t("cancelled.title"),
    paragraphs: [t("cancelled.body", { brand: o.brand, date: o.on }), o.until ? t("cancelled.until", { date: o.until }) : t("cancelled.now")],
    cta: { label: t("cancelled.cta"), url: o.account },
    footer: t("footer", { brand: o.brand }),
  };
}
