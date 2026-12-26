import { NextResponse, type NextRequest } from "next/server";
import { issuer, mcpUrl } from "@/lib/mcp";
import { backTo, packPending, parseAuthorize, PENDING_COOKIE } from "@/lib/mcp-rules";

// Un assistant demande un accès. Rien n'est accordé ici : la demande est vérifiée, mise de côté, puis montrée à la personne (/connect).
export function GET(request: NextRequest) {
  const asked = parseAuthorize(request.nextUrl.searchParams, mcpUrl());
  if (asked && "error" in asked) return NextResponse.redirect(backTo(asked.client, issuer(), asked.state, { error: asked.error }), 303);
  const res = NextResponse.redirect(`${issuer()}/connect`, 303);
  if (asked) res.cookies.set(PENDING_COOKIE, packPending(asked.ok), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 900 });
  else res.cookies.delete(PENDING_COOKIE); // assistant inconnu : la page dira que la demande n'est pas valable
  return res;
}
