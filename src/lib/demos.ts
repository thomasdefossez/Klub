import "server-only";
import { cache } from "react";
import { isLocale, type Locale } from "@/i18n/routing";
import { BRAND_DEFAULT } from "@/lib/brand";
import { env } from "@/lib/env";
import { scriptConfig } from "@/lib/paywall-config";
import { findArticle, snapshot } from "@/lib/paywall-preview";
import { PAYWALL_DEFAULT } from "@/lib/paywall-settings";
import { FetchError, fetchPage, parseSite } from "@/lib/safe-fetch";
import { siteColors, siteIcon, siteName, styleLinks } from "@/lib/site-brand";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

// Démos envoyées aux prospects : la page est lue une fois, à la création, puis montrée depuis la base.

const MAX_HTML = 2_500_000;
const STYLES_MS = 5_000;

export type Demo = {
  id: string; name: string; page_url: string; locale: Locale;
  primary_color: string; accent_color: string; logo_url: string | null; show_logo: boolean;
  created_at: string; expires_at: string; opens: number; last_open_at: string | null;
};

export const demoUrl = (d: Pick<Demo, "id" | "locale">) => `${env().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")}/${d.locale}/demo/${d.id}`;

/** Démos en cours, lues au nom de l'éditeur connecté : la base revérifie son droit. */
export async function getDemos(): Promise<Demo[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_demos");
  if (error) throw new Error(`admin_demos: ${error.code}`);
  return data as Demo[];
}

/** Lit le site du prospect : un article, son nom, ses couleurs et son icône. */
export async function readProspect(raw: string) {
  const { url, html } = await findArticle(raw);
  const signal = AbortSignal.timeout(STYLES_MS);
  // Une feuille illisible n'empêche rien : on fait avec les autres.
  const sheets = await Promise.all(
    styleLinks(html, url).map((l) => {
      const u = parseSite(l.href);
      return u ? fetchPage(u, signal, /^text\/css/i).then((r) => r.text, () => "") : "";
    }),
  );
  const inline = html.split(/<style\b/i).slice(1).map((s) => s.slice(0, s.search(/<\/style/i)));
  const copy = snapshot(html);
  if (copy.length > MAX_HTML) throw new FetchError("tooBig");
  return { url: url.href, html: copy, name: siteName(html, url), icon: siteIcon(html, url), ...siteColors(html, [...inline, ...sheets].join("\n")) };
}

const PUBLIC = "id, name, page_url, locale, primary_color, accent_color, logo_url, show_logo, created_at, expires_at, opens, last_open_at";

/** Démo d'un lien public, tant qu'il est valable. L'identifiant tiré au hasard est la seule clé. */
export const publicDemo = cache(async (id: string): Promise<Demo | null> => {
  if (!uuidSchema.safeParse(id).success) return null;
  const { data, error } = await adminClient().from("prospect_demos").select(PUBLIC).eq("id", id).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw new Error(`demo ${error.code}`);
  const d = data as Demo | null;
  return d && isLocale(d.locale) ? d : null;
});

export async function demoHtml(id: string): Promise<string> {
  const { data, error } = await adminClient().from("prospect_demos").select("html").eq("id", id).single();
  if (error) throw new Error(`demo html ${error.code}`);
  return (data as { html: string }).html;
}

export const demoConfig = (d: Demo, locale: Locale) =>
  scriptConfig(
    {
      name: d.name,
      subscribeUrl: env().NEXT_PUBLIC_SITE_URL, // jamais suivi : rien n'est cliquable dans l'aperçu
      login: true,
      institution: false,
      settings: PAYWALL_DEFAULT,
      brand: { ...BRAND_DEFAULT, primary_color: d.primary_color, accent_color: d.accent_color },
      logo: d.show_logo ? d.logo_url : null,
    },
    locale,
  );

export async function countOpen(id: string) {
  const { error } = await adminClient().rpc("demo_opened" as never, { p_id: id } as never);
  if (error) console.error("demo open", error.code);
}

/** Une démo terminée est effacée, avec la copie de la page. */
export async function purgeDemos() {
  const { error } = await adminClient().from("prospect_demos").delete().lte("expires_at", new Date().toISOString());
  if (error) console.error("demos purge", error.code);
}
