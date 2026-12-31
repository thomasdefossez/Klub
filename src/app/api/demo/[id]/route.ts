import { randomBytes } from "node:crypto";
import { after, type NextRequest } from "next/server";
import { isLocale } from "@/i18n/routing";
import { countOpen, demoConfig, demoHtml, publicDemo } from "@/lib/demos";
import { isEditor } from "@/lib/editor";
import { inOwnFrame, issuePage, previewResponse, sitePreview } from "@/lib/paywall-preview";

// GET /api/demo/<id>?lang=fr : la copie de l'article avec son paywall, dans le cadre de la page de démo. Public, le lien suffit.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!inOwnFrame(req.headers)) return new Response("Not found", { status: 404 });
  const nonce = randomBytes(16).toString("base64");
  try {
    const demo = await publicDemo((await params).id);
    if (!demo) return previewResponse(nonce, issuePage(nonce, "generic"));
    const l = req.nextUrl.searchParams.get("lang");
    const locale = isLocale(l) ? l : demo.locale;
    const [html, config, own] = await Promise.all([demoHtml(demo.id), demoConfig(demo, locale), isEditor()]);
    // Les visites de l'éditeur ne comptent pas. Les robots qui lisent les liens non plus : ils n'ouvrent pas le cadre.
    if (!own) after(() => countOpen(demo.id));
    return previewResponse(nonce, await sitePreview(nonce, { url: new URL(demo.page_url), html }, config, locale));
  } catch (e) {
    console.error("demo", e instanceof Error ? e.message : "failed");
    return previewResponse(nonce, issuePage(nonce, "generic"));
  }
}
