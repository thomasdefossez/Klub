import { mcpUrl, redeem, refresh } from "@/lib/mcp";
import { challengeOf, clientKey, CLIENTS, VERIFIER } from "@/lib/mcp-rules";

const reply = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (error: string, status = 400) => reply({ error }, status);

// Échange du code contre des jetons, puis renouvellement. L'assistant est un client public : c'est PKCE qui prouve que le code est le sien.
export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > 10_000) return fail("invalid_request", 413);
  const f = await request.formData().catch(() => null);
  const get = (k: string) => { const v = f?.get(k); return typeof v === "string" ? v : ""; };
  const client = clientKey(get("client_id"));
  if (!f) return fail("invalid_request");
  if (!client) return fail("invalid_client", 401);
  if (get("resource") && get("resource") !== mcpUrl()) return fail("invalid_target");
  try {
    if (get("grant_type") === "authorization_code") {
      if (!VERIFIER.test(get("code_verifier"))) return fail("invalid_request");
      if (get("redirect_uri") && get("redirect_uri") !== CLIENTS[client].redirect) return fail("invalid_grant");
      const g = await redeem(get("code"), client, challengeOf(get("code_verifier")));
      return g ? reply(g) : fail("invalid_grant");
    }
    if (get("grant_type") === "refresh_token") {
      const g = await refresh(get("refresh_token"), client);
      return g ? reply(g) : fail("invalid_grant");
    }
    return fail("unsupported_grant_type");
  } catch (e) {
    console.error("oauth: token", e instanceof Error ? e.message : "unknown");
    return fail("server_error", 500);
  }
}
