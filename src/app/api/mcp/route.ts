import { getSession, issuer } from "@/lib/mcp";
import { SCOPES } from "@/lib/mcp-rules";
import { serveMcp } from "@/lib/mcp-server";

export const maxDuration = 30;

const refuse = (status: number, headers: HeadersInit = {}) => new Response(null, { status, headers: { "Cache-Control": "no-store", ...headers } });

// Serveur MCP de Klubo. Les assistants l'appellent de serveur à serveur : une page web qui essaierait est refusée.
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== issuer()) return refuse(403);
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  try {
    const session = token ? await getSession(token) : null;
    if (!token || !session) {
      return refuse(401, { "WWW-Authenticate": `Bearer ${token ? 'error="invalid_token", ' : ""}resource_metadata="${issuer()}/.well-known/oauth-protected-resource/api/mcp", scope="${SCOPES.join(" ")}"` });
    }
    const res = await serveMcp(request, token, session);
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (e) {
    console.error("mcp: unavailable", e instanceof Error ? e.message : "unknown");
    return refuse(503, { "Retry-After": "10" });
  }
}
