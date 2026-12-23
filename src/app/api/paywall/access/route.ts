import type { NextRequest } from "next/server";
import { countApiCall } from "@/lib/api-usage";
import { accessFor, siteBySecret } from "@/lib/paywall";

// API de droits, appelée par le SERVEUR du média (jamais depuis le navigateur) :
//   GET  /api/paywall/access?token=…            Authorization: Bearer sk_…
//   POST /api/paywall/access  { "token": "…" }  Authorization: Bearer sk_…
// Réponse : { access: true|false, status, plan, expires }. Sans jeton : { access: false }.
const H = { "Cache-Control": "no-store" };

async function handle(req: NextRequest, token: unknown) {
  const tenantId = await siteBySecret(req.headers.get("authorization"));
  if (!tenantId) return Response.json({ error: "invalid_secret_key" }, { status: 401, headers: H });
  countApiCall(tenantId, "access");
  const a = await accessFor(tenantId, token);
  if ("reason" in a) return Response.json({ access: false }, { headers: H });
  return Response.json({ access: a.access, status: a.status, plan: a.plan, expires: a.expires }, { headers: H });
}

export async function GET(req: NextRequest) {
  return handle(req, req.nextUrl.searchParams.get("token") ?? "");
}
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { token?: unknown } | null;
  return handle(req, body?.token ?? "");
}
