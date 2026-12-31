import "server-only";
import { adminClient } from "@/lib/supabase/admin";
import { emailConfigured, sendEmail } from "@/lib/email";
import { endedMail, mailDay, mailMoney, mailTexts, offeredMail, paymentMail, renderMail, welcomeMail } from "@/lib/mail-content";
import { subscriberName } from "@/lib/subscriber-name";
import { subscribeUrl } from "@/lib/paywall-config";
import { defaultLocale, isLocale, type Locale } from "@/i18n/routing";

// E-mails automatiques aux abonnés, déclenchés par les webhooks Stripe et PayPal, et par les échéances Stancer.
// Inactifs tant que l'envoi d'e-mails n'est pas configuré. Une clé unique (type + référence) empêche tout doublon.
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
  paypal?: "late" | "cut"; // PayPal réessaie, ou a cessé d'essayer et l'accès est coupé
};

export async function sendSubscriberEmail(i: Input): Promise<MailOutcome> {
  if (!emailConfigured()) return "skipped";
  const db = adminClient();
  try {
    const { data: sub } = await db.from("subscribers").select("email, first_name, last_name, org_name, anonymized_at, free, status, offers(name, kind), payers(email)").eq("id", i.subscriberId).eq("tenant_id", i.tenantId).maybeSingle();
    const s = sub as { email: string; first_name: string | null; last_name: string | null; org_name: string | null; anonymized_at: string | null; free: boolean; status: string; offers: { name: string | null; kind: string } | { name: string | null; kind: string }[] | null; payers: { email: string } | null } | null;
    // Ce qui touche au paiement va au payeur, le reste à celui qui lit
    const payer = i.kind === "payment_failed" || i.kind === "payment_reminder" ? s?.payers?.email : null;
    const to = payer ?? s?.email;
    if (!s || !to || to.endsWith("@example.com")) return "skipped"; // jamais vers les données de démonstration
    if (i.kind === "ended" && s.free && s.status === "active") return "skipped"; // l'ancien abonnement est fini, mais l'accès offert continue
    const { data: row, error: dup } = await db.from("subscriber_emails").insert({ tenant_id: i.tenantId, subscriber_id: i.subscriberId, kind: i.kind, ref: i.ref.slice(0, 120), to_payer: !!payer } as never).select("id").single();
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
    const t = await mailTexts(locale);
    const brandName = tn.name;
    const page = await subscribeUrl({ tenantId: i.tenantId, name: tn.name, slug: tn.slug }, locale);
    const content = i.kind === "welcome"
      ? welcomeMail(t, { brand: brandName, page, email: s.email, offer: Array.isArray(s.offers) ? s.offers[0] : s.offers })
      : i.kind === "ended"
        ? endedMail(t, { brand: brandName, page })
        : i.kind === "offered"
          ? offeredMail(t, { brand: brandName, page, email: s.email, until: i.until ? mailDay(locale).format(new Date(`${i.until}T12:00:00Z`)) : null })
        : paymentMail(t, {
            brand: brandName,
            page,
            amount: mailMoney(locale, i.amountCents ?? 0, i.currency || "EUR"),
            reminder: i.kind === "payment_reminder",
            step: i.step,
            paypal: i.paypal,
            payer: payer ? { subscriber: subscriberName(s, ""), payUrl: i.payUrl } : undefined,
          });
    try {
      await sendEmail({ id: (row as { id: string }).id, to, ...renderMail({ name: brandName, ...b }, content) });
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
