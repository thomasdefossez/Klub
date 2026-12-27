import { createHash } from "node:crypto";
import { z } from "zod";

// Assistants autorisés à demander un accès. Leur identité et leur adresse de retour sont écrites ici, pas lues sur Internet :
// un inconnu ne peut donc pas présenter à un média une fausse demande d'accès. Sources, relues le 26/12/2026 :
// https://claude.com/docs/connectors/building/authentication et https://developers.openai.com/apps-sdk/build/auth
export const CLIENTS = {
  claude: { name: "Claude", host: "claude.ai", id: "https://claude.ai/oauth/mcp-oauth-client-metadata", redirect: "https://claude.ai/api/mcp/auth_callback" },
  chatgpt: { name: "ChatGPT", host: "chatgpt.com", id: "https://chatgpt.com/oauth/client.json", redirect: "https://chatgpt.com/connector_platform_oauth_redirect" },
} as const;
export type ClientKey = keyof typeof CLIENTS;
const KEYS = Object.keys(CLIENTS) as [ClientKey, ...ClientKey[]];
export const clientKey = (id: string | null) => KEYS.find((k) => CLIENTS[k].id === id) ?? null;

export const SCOPES = ["stats", "subscribers"] as const;
export const scopeOf = (people: boolean) => (people ? "stats subscribers" : "stats");

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
/** PKCE, méthode S256 : la seule acceptée. */
export const challengeOf = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");
export const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;

const pending = z.object({ client: z.enum(KEYS), challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/), state: z.string().max(2000).nullable() });
export type Pending = z.infer<typeof pending>;

type Asked = { ok: Pending } | { error: "invalid_request" | "unsupported_response_type" | "invalid_target"; client: ClientKey; state: string | null } | null;
/** Demande d'accès reçue d'un assistant. `null` : assistant ou adresse de retour inconnus, on ne renvoie personne nulle part. */
export function parseAuthorize(q: URLSearchParams, resource: string): Asked {
  const client = clientKey(q.get("client_id"));
  if (!client || q.get("redirect_uri") !== CLIENTS[client].redirect) return null;
  const state = q.get("state");
  if (q.get("response_type") !== "code") return { error: "unsupported_response_type", client, state };
  if (q.has("resource") && q.get("resource") !== resource) return { error: "invalid_target", client, state };
  const p = pending.safeParse({ client, challenge: q.get("code_challenge"), state });
  return p.success && q.get("code_challenge_method") === "S256" ? { ok: p.data } : { error: "invalid_request", client, state };
}

/** Retour chez l'assistant, avec un code ou un refus. */
export function backTo(client: ClientKey, issuer: string, state: string | null, result: { code: string } | { error: string }) {
  const u = new URL(CLIENTS[client].redirect);
  u.search = new URLSearchParams({ ...result, ...(state !== null && { state }), iss: issuer }).toString();
  return u.toString();
}

/** La demande attend dans un cookie pendant que la personne se connecte, quel que soit son moyen de connexion. */
export const PENDING_COOKIE = "klubo_connect";
export const packPending = (p: Pending) => Buffer.from(JSON.stringify(p)).toString("base64url");
export function readPending(raw: string | undefined): Pending | null {
  try {
    return pending.safeParse(JSON.parse(Buffer.from(raw ?? "", "base64url").toString("utf8"))).data ?? null;
  } catch {
    return null;
  }
}
