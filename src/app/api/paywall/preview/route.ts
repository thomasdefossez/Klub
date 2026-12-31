import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { getMembership } from "@/lib/dal";
import { paywallConfig, paywallSettings } from "@/lib/paywall-config";
import { demoPreview, findArticle, issuePage, sitePreview } from "@/lib/paywall-preview";
import { FetchError, parseSite } from "@/lib/safe-fetch";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 20;
const PER_HOUR = 30;
const WALK = ["paywall", "read"] as const;

// Contenu venu d'un autre site : origine isolée (sandbox sans allow-same-origin), aucun script sauf le nôtre, aucun envoi.
// « forms » : le formulaire de connexion du paywall répond, mais form-action interdit toujours l'envoi.
const csp = (nonce: string, forms: boolean) =>
  [
    `sandbox allow-scripts${forms ? " allow-forms" : ""}`,
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src https: 'unsafe-inline'",
    "img-src https: data:",
    "font-src https: data:",
    "form-action 'none'",
    "frame-ancestors 'self'",
    "upgrade-insecure-requests",
  ].join("; ");

// GET /api/paywall/preview?lang=fr[&url=…] : page d'exemple ou page du média, avec son paywall. Réservé aux comptes connectés.
export async function GET(req: NextRequest) {
  // Uniquement dans le cadre de la page « Paywall » : un lien envoyé à un client n'affiche jamais un autre site sous l'adresse de Klubo.
  if (req.headers.get("sec-fetch-dest") !== "iframe" || req.headers.get("sec-fetch-site") !== "same-origin") return new Response("Not found", { status: 404 });

  // Visite « comme un lecteur » : article bloqué (paywall), puis ouvert (read). Site d'exemple seulement.
  const walk = WALK.find((w) => w === req.nextUrl.searchParams.get("walk"));
  const nonce = randomBytes(16).toString("base64");
  const send = (html: string) =>
    new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": csp(nonce, !!walk), "Cache-Control": "private, no-store" } });

  const m = await getMembership();
  if (!m) return send(issuePage(nonce, "generic"));
  const l = req.nextUrl.searchParams.get("lang");
  const locale = isLocale(l) ? l : defaultLocale;
  const url = walk ? null : req.nextUrl.searchParams.get("url");
  const { tenant } = m;

  try {
    const base = await paywallConfig({ tenantId: tenant.id, name: tenant.name, slug: tenant.slug }, locale);
    const config = walk ? { ...base, walk, ask: (await paywallSettings(tenant.id)).mode === "newsletter" } : base;
    if (!url) {
      const t = await getTranslations({ locale, namespace: "paywall.preview" });
      return send(await demoPreview(nonce, config, locale, t("demoTitle")));
    }
    const since = new Date(Date.now() - 3600_000).toISOString();
    const { count, error } = await adminClient().from("audit_log").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("action", "paywall.preview").gte("at", since);
    if (error) throw new Error(`audit ${error.code}`);
    if ((count ?? 0) >= PER_HOUR) return send(issuePage(nonce, "tooMany"));
    const supabase = await createClient();
    const logged = await supabase.rpc("log_action", { tid: tenant.id, act: "paywall.preview", tgt: parseSite(url)?.hostname ?? "?" });
    if (logged.error) throw new Error(`log ${logged.error.code}`);
    return send(await sitePreview(nonce, await findArticle(url), config, locale));
  } catch (e) {
    if (e instanceof FetchError) return send(issuePage(nonce, e.issue));
    console.error("paywall preview", e instanceof Error ? e.message : "failed");
    return send(issuePage(nonce, "generic"));
  }
}
