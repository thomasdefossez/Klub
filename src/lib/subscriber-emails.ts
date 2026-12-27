import "server-only";
import { getTranslations } from "next-intl/server";
import { adminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { BRAND_DEFAULT, HEX, logoUrl } from "@/lib/brand";
import { brandEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { isPeriod } from "@/lib/offers";
import { subscriberName } from "@/lib/subscriber-name";
import { subscribeUrl } from "@/lib/paywall-config";
import { defaultLocale, intlLocale, isLocale, type Locale } from "@/i18n/routing";

// E-mails automatiques aux abonnés, déclenchés par les webhooks Stripe.
// Inactifs tant que Brevo n'est pas configuré. Une clé unique (type + référence) empêche tout doublon.
// Ne lève jamais d'erreur : un e-mail raté ne doit pas faire échouer le traitement du paiement.

export type MailKind = "welcome" | "payment_failed" | "payment_reminder" | "ended" | "offered";
// skipped : personne à qui écrire (ou e-mails non configurés) ; duplicate : déjà parti.
export type MailOutcome = "sent" | "duplicate" | "skipped" | "failed";
type Input = {
  tenantId: string;
  subscriberId: string;
  kind: MailKind;
  ref: string;
  locale?: string | null;
  amountCents?: number;
  currency?: string;
  payUrl?: string | null; // page de paiement de la facture
  until?: string | null; // accès offert : dernier jour, ou null
  step?: number; // rappel de paiement : 1, 2 ou 3
};

export async function sendSubscriberEmail(i: Input): Promise<MailOutcome> {
  if (!emailConfigured()) return "skipped";
  const db = adminClient();
  try {
    const { data: sub } = await db.from("subscribers").select("email, first_name, last_name, org_name, anonymized_at, offers(name, kind), payers(email)").eq("id", i.subscriberId).eq("tenant_id", i.tenantId).maybeSingle();
    const s = sub as { email: string; first_name: string | null; last_name: string | null; org_name: string | null; anonymized_at: string | null; offers: { name: string | null; kind: string } | { name: string | null; kind: string }[] | null; payers: { email: string } | null } | null;
    // Ce qui touche au paiement va au payeur, le reste à celui qui lit
    const payer = i.kind === "payment_failed" || i.kind === "payment_reminder" ? s?.payers?.email : null;
    const to = payer ?? s?.email;
    if (!s || !to || to.endsWith("@example.com")) return "skipped"; // jamais vers les données de démonstration
    const { error: dup } = await db.from("subscriber_emails").insert({ tenant_id: i.tenantId, subscriber_id: i.subscriberId, kind: i.kind, ref: i.ref.slice(0, 120) } as never);
    if (dup) {
      if (dup.code === "23505") return "duplicate"; // déjà envoyé (ou en cours)
      throw new Error(dup.message);
    }

    const [{ data: tenant }, { data: brand }] = await Promise.all([
      db.from("tenants").select("name, slug").eq("id", i.tenantId).maybeSingle(),
      db.from("brand_settings").select("primary_color, logo_path").eq("tenant_id", i.tenantId).maybeSingle(),
    ]);
    const tn = tenant as { name: string; slug: string } | null;
    if (!tn) return "skipped";
    const b = brand as { primary_color: string; logo_path: string | null } | null;
    const locale: Locale = isLocale(i.locale) ? i.locale : defaultLocale;
    const t = await getTranslations({ locale, namespace: "mail" });
    const name = tn.name;
    const offer = Array.isArray(s.offers) ? s.offers[0] : s.offers;

    let subject = "", title = "", paragraphs: string[] = [], cta: { label: string; url: string } | undefined;
    if (i.kind === "welcome") {
      subject = t("welcome.subject", { brand: name });
      title = t("welcome.title");
      const plan = offer?.name ?? (isPeriod(offer?.kind) ? t(`plan.${offer.kind}`) : null);
      paragraphs = [plan ? t("welcome.body", { plan, brand: name }) : t("welcome.bodyNoPlan", { brand: name }), t("welcome.login", { email: s.email })];
      cta = { label: t("welcome.cta"), url: `${await subscribeUrl({ tenantId: i.tenantId, name, slug: tn.slug }, locale)}/account` };
    } else if (i.kind === "offered") {
      const date = i.until && new Intl.DateTimeFormat(intlLocale[locale], { dateStyle: "long", timeZone: "Europe/Paris" }).format(new Date(`${i.until}T12:00:00Z`));
      subject = t("offered.subject", { brand: name });
      title = t("offered.title");
      paragraphs = [date ? t("offered.until", { brand: name, date }) : t("offered.body", { brand: name }), t("welcome.login", { email: s.email })];
      cta = { label: t("cancelled.cta"), url: `${await subscribeUrl({ tenantId: i.tenantId, name, slug: tn.slug }, locale)}/account` };
    } else if (i.kind === "payment_failed" || i.kind === "payment_reminder") {
      const amount = new Intl.NumberFormat(intlLocale[locale], { style: "currency", currency: (i.currency || "EUR").toUpperCase() }).format((i.amountCents ?? 0) / 100);
      if (i.kind === "payment_failed") {
        subject = t("failed.subject", { brand: name });
        title = t("failed.title");
        paragraphs = [t("failed.body", { amount, brand: name })];
      } else {
        const n = i.step === 1 || i.step === 2 ? i.step : 3;
        subject = t(`reminder.${n}.subject`, { brand: name });
        title = t(`reminder.${n}.title`);
        paragraphs = [t(`reminder.${n}.body`, { amount, brand: name }), t("reminder.paid")];
      }
      // Espace abonné : la nouvelle carte sert aussi aux prochaines échéances et relance la facture impayée.
      // Le payeur, lui, n'a pas cet espace : il règle la facture directement.
      if (payer) {
        const step = i.kind === "payment_failed" ? "failed" : "reminder.1"; // les textes suivants parlent de « votre accès »
        subject = t(`${step}.subject`, { brand: name });
        title = t(`${step}.title`);
        paragraphs = [t("failed.beneficiary", { amount, name: subscriberName(s, ""), brand: name })];
      }
      cta = { label: t(payer && i.payUrl ? "failed.pay" : "failed.cta"), url: payer && i.payUrl ? i.payUrl : `${await subscribeUrl({ tenantId: i.tenantId, name, slug: tn.slug }, locale)}/account` };
    } else {
      subject = t("ended.subject", { brand: name });
      title = t("ended.title");
      paragraphs = [t("ended.body", { brand: name })];
      cta = { label: t("ended.cta"), url: await subscribeUrl({ tenantId: i.tenantId, name, slug: tn.slug }, locale) };
    }
    const footer = payer || i.kind === "offered" ? name : t("footer", { brand: name }); // « votre abonnement » serait faux pour un payeur
    try {
      await sendEmail({
        to,
        fromName: name,
        subject,
        text: [title, "", ...paragraphs, ...(cta ? ["", `${cta.label} : ${cta.url}`] : []), "", footer].join("\n"),
        html: brandEmailHtml({
          brand: name,
          logo: logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, b?.logo_path ?? null),
          color: b?.primary_color && HEX.test(b.primary_color) ? b.primary_color : BRAND_DEFAULT.primary_color,
          title,
          paragraphs,
          cta,
          footer,
        }),
      });
    } catch (e) {
      // Échec d'envoi : on libère la clé pour qu'un nouvel événement puisse réessayer.
      await db.from("subscriber_emails").delete().eq("kind", i.kind).eq("ref", i.ref.slice(0, 120));
      throw e;
    }
    return "sent";
  } catch (e) {
    console.error(`subscriber email ${i.kind} failed`, e instanceof Error ? e.message : "unknown");
    return "failed";
  }
}
