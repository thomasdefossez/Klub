import "server-only";
import { randomBytes } from "node:crypto";
import { env } from "@/lib/env";
import { SCOPES, scopeOf, sha256, type ClientKey } from "@/lib/mcp-rules";
import { adminClient } from "@/lib/supabase/admin";

// Accès des assistants IA, en lecture seule. Les droits et le cloisonnement sont dans la base (migration 20261226000040_mcp.sql).
export const issuer = () => new URL(env().NEXT_PUBLIC_SITE_URL).origin;
export const mcpUrl = () => `${issuer()}/api/mcp`;

export const resourceMetadata = () => ({
  resource: mcpUrl(), resource_name: "Klubo", authorization_servers: [issuer()], scopes_supported: SCOPES, bearer_methods_supported: ["header"],
});
export const serverMetadata = () => ({
  issuer: issuer(),
  authorization_endpoint: `${issuer()}/api/oauth/authorize`,
  token_endpoint: `${issuer()}/api/oauth/token`,
  scopes_supported: SCOPES,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  token_endpoint_auth_methods_supported: ["none"],
  code_challenge_methods_supported: ["S256"],
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
});

export const newToken = () => randomBytes(32).toString("base64url");
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

async function rpc<T>(fn: string, args: object): Promise<T> {
  const { data, error } = await adminClient().rpc(fn, args as never);
  if (error) throw Object.assign(new Error(`${fn}: ${error.code}`), { code: error.code });
  return data as T;
}

type Grant = { access_token: string; refresh_token: string; token_type: "Bearer"; expires_in: number; scope: string };
async function grant(fn: "mcp_redeem" | "mcp_refresh", token: string, client: ClientKey, extra: object): Promise<Grant | null> {
  if (!TOKEN.test(token)) return null;
  const access = newToken();
  const refresh = newToken();
  const people = await rpc<boolean | null>(fn, { [fn === "mcp_redeem" ? "p_code" : "p_token"]: sha256(token), p_client: client, ...extra, p_access: sha256(access), p_refresh: sha256(refresh) });
  return people === null ? null : { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 3600, scope: scopeOf(people) };
}
export const redeem = (code: string, client: ClientKey, challenge: string) => grant("mcp_redeem", code, client, { p_challenge: challenge });
export const refresh = (token: string, client: ClientKey) => grant("mcp_refresh", token, client, {});

export type Session = { brand: string; tools: string[] };
export async function getSession(token: string): Promise<Session | null> {
  if (!TOKEN.test(token)) return null;
  return (await rpc<Session[]>("mcp_session", { p_token: sha256(token) }))[0] ?? null;
}
export const callTool = (token: string, tool: string, args: object) => rpc<unknown>("mcp_call", { p_token: sha256(token), p_tool: tool, p_args: args });
