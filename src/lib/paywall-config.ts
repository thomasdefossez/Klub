import "server-only";
import { getTranslations } from "next-intl/server";
import { adminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { BRAND_DEFAULT, HEX, inkOn, logoUrl, type Brand } from "@/lib/brand";
import { emailConfigured, emailIssues } from "@/lib/email";
import { PAYWALL_DEFAULT, type PaywallSettings } from "@/lib/paywall-settings";
import type { Locale } from "@/i18n/routing";
import { institutionOffered } from "@/lib/institutions";
import type { Site } from "@/lib/paywall";

// Ce que le script du média a besoin de savoir : couleurs de « Ma page », lien d'abonnement et textes dans la langue du site.
const RADIUS = { round: "999px", soft: "12px", square: "2px" } as const;
const FONTS = { modern: "system-ui, sans-serif", editorial: "Georgia, serif", classic: "Georgia, 'Times New Roman', serif", pop: "system-ui, sans-serif" } as const;

export async function subscribeUrl(site: Site, locale: Locale) {
  const { data } = await adminClient().from("custom_domains").select("hostname, verified, dns_ok").eq("tenant_id", site.tenantId).maybeSingle();
  const d = data as { hostname: string; verified: boolean; dns_ok: boolean } | null;
  return d?.verified && d.dns_ok ? `https://${d.hostname}/${locale}` : `${env().NEXT_PUBLIC_SITE_URL}/${locale}/s/${site.slug}`;
}

// Diagnostic dans les journaux Vercel : uniquement le nom du problème, jamais la valeur (une fois par instance).
let issuesLogged = false;
function logEmailIssues() {
  if (issuesLogged) return;
  issuesLogged = true;
  const issues = emailIssues();
  if (issues.length) console.warn(`[email] configuration incomplète : ${issues.join(", ")}`);
}

/** Réglages du média, ou ceux d'origine (rien d'enregistré, ou lecture impossible : le paywall ne doit jamais disparaître). */
export async function paywallSettings(tenantId: string): Promise<PaywallSettings> {
  const { data, error } = await adminClient().from("paywall_settings").select("*").eq("tenant_id", tenantId).maybeSingle();
  if (error) console.error("paywall settings", error.code);
  return { ...PAYWALL_DEFAULT, ...((data as Partial<PaywallSettings> | null) ?? {}) };
}

export async function paywallConfig(site: Site, locale: Locale) {
  logEmailIssues();
  const settings = await paywallSettings(site.tenantId);
  const { data } = await adminClient().from("brand_settings").select("primary_color, accent_color, bg_color, font, corners, logo_path").eq("tenant_id", site.tenantId).maybeSingle();
  const brand = { ...BRAND_DEFAULT, ...((data as Partial<Brand> | null) ?? {}) } as Brand;
  return scriptConfig(
    {
      name: site.name,
      subscribeUrl: await subscribeUrl(site, locale),
      login: emailConfigured(),
      // « Lire avec mon établissement » : seulement si le média a l'option et au moins une licence ouverte
      institution: emailConfigured() && (await institutionOffered(site.tenantId)),
      settings,
      brand,
      logo: logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, brand.logo_path),
    },
    locale,
  );
}

type ScriptInput = { name: string; subscribeUrl: string; login: boolean; institution: boolean; settings: PaywallSettings; brand: Brand; logo: string | null };

/** Ce que reçoit paywall.js. Sert aussi aux démos des prospects, qui n'ont pas de compte. */
export async function scriptConfig({ name, subscribeUrl, login, institution, settings, brand: b, logo }: ScriptInput, locale: Locale) {
  const safe = (v: string, d: string) => (HEX.test(v) ? v : d);
  const primary = safe(b.primary_color, BRAND_DEFAULT.primary_color);
  const bg = safe(b.bg_color, BRAND_DEFAULT.bg_color);
  const accent = safe(b.accent_color, BRAND_DEFAULT.accent_color);
  const t = await getTranslations({ locale, namespace: "pw" });
  return {
    name,
    subscribeUrl,
    login,
    institution,
    // Le script ne demande le droit de lire à Klubo que si le média laisse passer certains visiteurs.
    gate: settings.mode !== "strict" || settings.open_social || settings.open_search,
    // Un abonné peut offrir l'article qu'il lit
    gift: settings.gift_per_month > 0,
    keep: settings.keep_paragraphs,
    layout: settings.layout,
    style: {
      primary,
      primaryInk: inkOn(primary),
      accent,
      accentInk: inkOn(accent),
      bg,
      text: inkOn(bg),
      radius: RADIUS[b.corners] ?? RADIUS.round,
      font: FONTS[b.font] ?? FONTS.modern,
      logo,
    },
    t: {
      locked: t("locked"),
      headline: settings.headline ?? t("headline"),
      sub: settings.message ?? t("sub", { brand: name }),
      subscribe: settings.button ?? t("subscribe"),
      haveSubQ: t("haveSubQ"),
      login: t("login"),
      email: t("email"),
      sendCode: t("sendCode"),
      codeSent: t.raw("codeSent") as string,
      code: t("code"),
      verify: t("verify"),
      otherEmail: t("otherEmail"),
      badCode: t("badCode"),
      tooMany: t("tooMany"),
      noAccess: t("noAccess"),
      unavailable: t("unavailable"),
      logout: t("logout"),
      instQ: t("instQ"),
      instLogin: t("instLogin"),
      instEmail: t("instEmail"),
      instCodeSent: t.raw("instCodeSent") as string,
      instFull: t("instFull"),
      instNoAccess: t.raw("instNoAccess") as string,
      instVia: t.raw("instVia") as string,
      close: t("close"),
      nlHeadline: settings.nl_headline ?? t("nlHeadline"),
      nlSub: settings.nl_message ?? t("nlSub", { n: settings.free_articles }),
      nlButton: t("nlButton"),
      nlConsent: t("nlConsent", { brand: name }),
      nlError: t("nlError"),
      giftOffer: t("giftOffer"),
      giftLink: t("giftLink"),
      giftCopy: t("giftCopy"),
      giftCopied: t("giftCopied"),
      giftSend: t("giftSend"),
      giftHeadline: t("giftHeadline"),
      giftSub: t("giftSub", { brand: name }),
      giftButton: t("giftButton"),
      giftGone: t("giftGone"),
      giftVia: t("giftVia", { brand: name }),
    },
  };
}
