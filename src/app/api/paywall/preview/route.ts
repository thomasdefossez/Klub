import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { getMembership } from "@/lib/dal";
import { paywallConfig, paywallSettings } from "@/lib/paywall-config";
import { demoPreview, findArticle, inOwnFrame, issuePage, previewResponse, sitePreview } from "@/lib/paywall-preview";
import { FetchError, parseSite } from "@/lib/safe-fetch";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 20;
const PER_HOUR = 30;
const WALK = ["paywall", "read"] as const;

// GET /api/paywall/preview?lang=fr[&url=…] : page d'exemple ou page du média, avec son paywall. Réservé aux comptes connectés.
export async function GET(req: NextRequest) {
  if (!inOwnFrame(req.headers)) return new Response("Not found", { status: 404 });

  // Visite « comme un lecteur » : article bloqué (paywall), puis ouvert (read). Site d'exemple seulement.
  const walk = WALK.find((w) => w === req.nextUrl.searchParams.get("walk"));
  const nonce = randomBytes(16).toString("base64");
  const send = (html: string) => previewResponse(nonce, html, !!walk);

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
      const t = await getTranslations({ locale, namespace: "paywall.preview.demo" });
      const list = (k: "sections" | "body" | "others") => t(k).split("|");
      const page = { site: tenant.name, sections: list("sections"), subscribe: t("subscribe"), kicker: t("kicker"), title: t("title"), lead: t("lead"), body: list("body"), more: t("more"), others: list("others") };
      return send(await demoPreview(nonce, config, locale, page));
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
