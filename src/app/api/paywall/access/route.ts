import type { NextRequest } from "next/server";
import { countApiCall } from "@/lib/api-usage";
import { accessFor, siteBySecret } from "@/lib/paywall";
import { paywallSettings } from "@/lib/paywall-config";
import { visit } from "@/lib/paywall-visit";

// API de droits, appelée par le SERVEUR du média (jamais depuis le navigateur) :
//   GET  /api/paywall/access?token=…            Authorization: Bearer sk_…
//   POST /api/paywall/access  { "token": "…" }  Authorization: Bearer sk_…
//   POST accepte aussi { visitor, page, referrer } : cookie klubo_visitor, adresse de l'article et provenance.
//   Ils servent aux articles offerts, à l'infolettre et aux visiteurs laissés libres ; sans eux, seuls les abonnés passent.
// Réponse : { access: true|false, status, plan, expires }, ou { access, reason, visitor? } pour un visiteur sans abonnement actif.
// Lecteur d'une institution : plan "institution". Lecteur d'un pass commun : plan "pass".
// `visitor`, quand il est là, est à remettre dans le cookie klubo_visitor.
const H = { "Cache-Control": "no-store" };

type Body = { token?: unknown; visitor?: unknown; page?: unknown; referrer?: unknown };

async function handle(req: NextRequest, body: Body) {
  const tenantId = await siteBySecret(req.headers.get("authorization"));
  if (!tenantId) return Response.json({ error: "invalid_secret_key" }, { status: 401, headers: H });
  countApiCall(tenantId, "access");
  const a = await accessFor(tenantId, body.token ?? "");
  if (!a.access) {
    const v = visit(tenantId, await paywallSettings(tenantId), { visitor: body.visitor, page: body.page, ref: body.referrer });
    if (v.access || "reason" in a) return Response.json(v, { headers: H });
  }
  if ("reason" in a) return Response.json({ access: false }, { headers: H });
  return Response.json({ access: a.access, status: a.status, plan: a.plan, expires: a.expires }, { headers: H });
}

export async function GET(req: NextRequest) {
  return handle(req, { token: req.nextUrl.searchParams.get("token") });
}
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as Body | null;
  return handle(req, body ?? {});
}
