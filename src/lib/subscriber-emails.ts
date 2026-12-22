import "server-only";
import { getTranslations } from "next-intl/server";
import { adminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { BRAND_DEFAULT, HEX, logoUrl } from "@/lib/brand";
import { brandEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { subscribeUrl } from "@/lib/paywall-config";
import { defaultLocale, intlLocale, isLocale, type Locale } from "@/i18n/routing";

// E-mails automatiques aux abonnés, déclenchés par les webhooks Stripe.
// Inactifs tant que Brevo n'est pas configuré. Une clé unique (type + référence) empêche tout doublon.
// Ne lève jamais d'erreur : un e-mail raté ne doit pas faire échouer le traitement du paiement.

export type MailKind = "welcome" | "payment_failed" | "ended";
type Input = {
  tenantId: string;
  subscriberId: string;
  kind: MailKind;
  ref: string;
  locale?: string | null;
  amountCents?: number;
  currency?: string;
  invoiceUrl?: string | null;
};

export async function sendSubscriberEmail(i: Input) {
  if (!emailConfigured()) return;
  const db = adminClient();
  try {
    const { data: sub } = await db.from("subscribers").select("email, offers(kind)").eq("id", i.subscriberId).eq("tenant_id", i.tenantId).maybeSingle();
    const s = sub as { email: string; offers: { kind: string } | { kind: string }[] | null } | null;
    if (!s?.email || s.email.endsWith("@example.com")) return; // jamais vers les données de démonstration
    const { error: dup } = await db.from("subscriber_emails").insert({ tenant_id: i.tenantId, subscriber_id: i.subscriberId, kind: i.kind, ref: i.ref.slice(0, 120) } as never);
    if (dup) return; // déjà envoyé (ou en cours)

    const [{ data: tenant }, { data: brand }] = await Promise.all([
      db.from("tenants").select("name, slug").eq("id", i.tenantId).maybeSingle(),
      db.from("brand_settings").select("primary_color, logo_path").eq("tenant_id", i.tenantId).maybeSingle(),
    ]);
    const tn = tenant as { name: string; slug: string } | null;
    if (!tn) return;
    const b = brand as { primary_color: string; logo_path: string | null } | null;
    const locale: Locale = isLocale(i.locale) ? i.locale : defaultLocale;
    const t = await getTranslations({ locale, namespace: "mail" });
    const name = tn.name;
    const offer = Array.isArray(s.offers) ? s.offers[0] : s.offers;

    let subject = "", title = "", paragraphs: string[] = [], cta: { label: string; url: string } | undefined;
    if (i.kind === "welcome") {
      subject = t("welcome.subject", { brand: name });
      title = t("welcome.title");
      const plan = offer?.kind === "month" || offer?.kind === "year" ? t(`plan.${offer.kind}`) : null;
      paragraphs = [plan ? t("welcome.body", { plan, brand: name }) : t("welcome.bodyNoPlan", { brand: name }), t("welcome.login", { email: s.email })];
      cta = { label: t("welcome.cta"), url: `${await subscribeUrl({ tenantId: i.tenantId, name, slug: tn.slug }, locale)}/account` };
    } else if (i.kind === "payment_failed") {
      const amount = new Intl.NumberFormat(intlLocale[locale], { style: "currency", currency: (i.currency || "EUR").toUpperCase() }).format((i.amountCents ?? 0) / 100);
      subject = t("failed.subject", { brand: name });
      title = t("failed.title");
      paragraphs = [t("failed.body", { amount, brand: name })];
      if (i.invoiceUrl) cta = { label: t("failed.cta"), url: i.invoiceUrl };
    } else {
      subject = t("ended.subject", { brand: name });
      title = t("ended.title");
      paragraphs = [t("ended.body", { brand: name })];
      cta = { label: t("ended.cta"), url: await subscribeUrl({ tenantId: i.tenantId, name, slug: tn.slug }, locale) };
    }
    const footer = t("footer", { brand: name });
    try {
      await sendEmail({
        to: s.email,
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
  } catch (e) {
    console.error(`subscriber email ${i.kind} failed`, e instanceof Error ? e.message : "unknown");
  }
}
