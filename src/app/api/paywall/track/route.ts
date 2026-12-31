import { cleanPage, recordLater, setTracking } from "@/lib/activity";
import { countApiCall } from "@/lib/api-usage";
import { cleanSource, readAgent } from "@/lib/origin";
import { CORS, accessFor, json, siteByKey } from "@/lib/paywall";

// POST /api/paywall/track { site, token, consent, type?, page?, ref? } : choix du lecteur sur le suivi, puis sa navigation s'il accepte.
// Un visiteur sans jeton n'est pas identifiable : rien n'est enregistré pour lui.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { site?: unknown; token?: unknown; consent?: unknown; type?: unknown; page?: unknown; ref?: unknown } | null;
  const site = await siteByKey(body?.site);
  if (!site) return json({ error: "unknown_site" }, 404);
  countApiCall(site.tenantId, "me");
  if (typeof body?.consent !== "boolean") return json({ ok: false }, 400);
  const a = await accessFor(site.tenantId, body.token);
  if (!a.subscriberId) return json({ ok: false });
  const saved = await setTracking(site.tenantId, a.subscriberId, body.consent);
  const page = cleanPage(body.page);
  if (body.consent && saved && page && (body.type === "view" || body.type === "click")) {
    const { device, browser, app } = readAgent(req.headers.get("user-agent"));
    const type = body.type === "click" ? "paywall_click" : a.access ? "article_view" : "paywall_view";
    recordLater(site.tenantId, a.subscriberId, { type, page, source: cleanSource(body.ref) ?? app, device, browser });
  }
  return json({ ok: saved });
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
