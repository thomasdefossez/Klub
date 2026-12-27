import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { after } from "next/server";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { BRAND_DEFAULT, HEX, logoUrl } from "@/lib/brand";
import { brandEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { env } from "@/lib/env";
import type { Site } from "@/lib/paywall";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Infolettre en double opt-in : l'adresse laissée sur le paywall attend un clic dans l'e-mail de confirmation
// avant d'entrer dans la liste du média. Personne ne peut donc inscrire l'adresse d'un autre.

/** Un lien de confirmation vaut 7 jours. */
export const CONFIRM_DAYS = 7;
/** Une adresse en attente ne reçoit pas plus d'un e-mail par jour, même si le formulaire est renvoyé. */
const RESEND_HOURS = 24;
/** Au-delà, plus aucun e-mail de confirmation ne part pendant l'heure (un robot qui remplit le formulaire) ; la lecture, elle, reste ouverte. */
export const MAX_PENDING_PER_HOUR = 300;

const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

export type SignupOutcome = "listed" | "pending" | "sent" | "capped" | "failed";

/**
 * Enregistre une demande d'inscription et envoie l'e-mail de confirmation après la réponse.
 * Le résultat ne sert qu'aux journaux : le lecteur reçoit toujours la même réponse.
 */
export async function requestSignup(site: Site, email: string, locale: Locale, consentText: string, page: string | null): Promise<SignupOutcome> {
  const db = adminClient();
  const since = new Date(Date.now() - 3600_000).toISOString();
  // Les deux lectures sont toujours faites, pour que le temps de réponse dise le moins possible sur la liste.
  const [{ data: row, error }, { count, error: failed }] = await Promise.all([
    db.from("newsletter_signups").select("confirmed_at, sent_at").eq("tenant_id", site.tenantId).eq("email", email).maybeSingle(),
    db.from("newsletter_signups").select("email", { count: "exact", head: true }).eq("tenant_id", site.tenantId).is("confirmed_at", null).gte("sent_at", since),
  ]);
  if (error || failed) return "failed";
  const known = row as { confirmed_at: string | null; sent_at: string | null } | null;
  // Déjà dans la liste : rien ne change, la preuve d'accord d'origine est gardée.
  if (known?.confirmed_at) return "listed";
  if (known?.sent_at && Date.now() - new Date(known.sent_at).getTime() < RESEND_HOURS * 3600_000) return "pending";
  if ((count ?? 0) >= MAX_PENDING_PER_HOUR) return "capped";

  const token = randomBytes(32).toString("base64url");
  const now = new Date().toISOString();
  const { error: saved } = await db
    .from("newsletter_signups")
    .upsert({ tenant_id: site.tenantId, email, consent_text: consentText, consented_at: now, page, sent_at: now, token_hash: tokenHash(token), confirmed_at: null } as never, { onConflict: "tenant_id,email" });
  if (saved) {
    console.error("newsletter signup", saved.code);
    return "failed";
  }
  if (emailConfigured()) after(() => mailConfirmation(site, email, locale, token));
  return "sent";
}

async function mailConfirmation(site: Site, email: string, locale: Locale, token: string) {
  try {
    const t = await getTranslations({ locale, namespace: "mail.nlConfirm" });
    const { data } = await adminClient().from("brand_settings").select("primary_color, logo_path").eq("tenant_id", site.tenantId).maybeSingle();
    const brand = data as { primary_color: string | null; logo_path: string | null } | null;
    const url = `${env().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")}/api/paywall/newsletter/confirm?t=${token}&l=${locale}`;
    const title = t("title", { brand: site.name });
    const paragraphs = [t("intro", { brand: site.name }), t("ignore")];
    const footer = t("footer", { brand: site.name });
    const cta = { label: t("cta"), url };
    await sendEmail({
      to: email,
      fromName: site.name,
      subject: t("subject", { brand: site.name }),
      text: [title, "", paragraphs[0], "", `${cta.label} : ${url}`, "", paragraphs[1], "", footer].join("\n"),
      html: brandEmailHtml({
        brand: site.name,
        logo: logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, brand?.logo_path ?? null),
        color: brand?.primary_color && HEX.test(brand.primary_color) ? brand.primary_color : BRAND_DEFAULT.primary_color,
        title,
        paragraphs,
        cta,
        footer,
      }),
    });
  } catch (e) {
    console.error("newsletter confirmation email", e instanceof Error ? e.message : "unknown");
  }
}

/** Lien de confirmation : nom du média si le lien est valable (à afficher avant le clic), sinon null. */
export async function pendingSignup(token: unknown): Promise<{ brand: string } | null> {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const since = new Date(Date.now() - CONFIRM_DAYS * 86400_000).toISOString();
  const { data } = await adminClient().from("newsletter_signups").select("tenants(name)").eq("token_hash", tokenHash(token)).is("confirmed_at", null).gte("sent_at", since).maybeSingle();
  const row = data as { tenants: { name: string } | { name: string }[] | null } | null;
  if (!row) return null;
  const t = Array.isArray(row.tenants) ? row.tenants[0] : row.tenants;
  return { brand: t?.name ?? "" };
}

/** Clic sur « Confirmer » : l'adresse entre dans la liste, le lien ne sert plus. */
export async function confirmSignup(token: unknown): Promise<{ brand: string } | null> {
  const pending = await pendingSignup(token);
  if (!pending) return null;
  const since = new Date(Date.now() - CONFIRM_DAYS * 86400_000).toISOString();
  const { data, error } = await adminClient()
    .from("newsletter_signups")
    .update({ confirmed_at: new Date().toISOString(), token_hash: null } as never)
    .eq("token_hash", tokenHash(token as string))
    .is("confirmed_at", null)
    .gte("sent_at", since)
    .select("email");
  if (error || !data?.length) return null;
  return pending;
}

/** Nombre d'adresses confirmées, vu par la personne connectée (RLS : 0 pour le rôle lecture seule). */
export async function newsletterCount(tenantId: string): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase.from("newsletter_signups").select("email", { count: "exact", head: true }).eq("tenant_id", tenantId).not("confirmed_at", "is", null);
  if (error) console.error("newsletter count", error.code);
  return count ?? 0;
}

/** Une adresse est effacée 3 ans après le dernier accord ; une demande jamais confirmée, au bout de 7 jours. */
export async function purgeNewsletter() {
  const limit = new Date();
  limit.setFullYear(limit.getFullYear() - 3);
  const db = adminClient();
  const { error } = await db.from("newsletter_signups").delete().lt("consented_at", limit.toISOString());
  if (error) console.error("newsletter purge", error.code);
  const stale = new Date(Date.now() - CONFIRM_DAYS * 86400_000).toISOString();
  const { error: unconfirmed } = await db.from("newsletter_signups").delete().is("confirmed_at", null).lt("sent_at", stale);
  if (unconfirmed) console.error("newsletter purge pending", unconfirmed.code);
}
