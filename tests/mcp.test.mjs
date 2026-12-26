import assert from "node:assert/strict";
import { test } from "node:test";
import { backTo, challengeOf, CLIENTS, packPending, parseAuthorize, readPending, sha256, VERIFIER } from "../src/lib/mcp-rules.ts";

const resource = "https://klubo.test/api/mcp";
const challenge = challengeOf("v".repeat(43));
const ask = (over = {}) => new URLSearchParams(Object.entries({
  response_type: "code", client_id: CLIENTS.claude.id, redirect_uri: CLIENTS.claude.redirect, code_challenge: challenge, code_challenge_method: "S256", state: "s1", resource, ...over,
}).filter(([, v]) => v !== null));

test("demande d'accès : bonne forme", () => {
  assert.deepEqual(parseAuthorize(ask(), resource), { ok: { client: "claude", challenge, state: "s1" } });
  assert.deepEqual(parseAuthorize(ask({ state: null, resource: null }), resource), { ok: { client: "claude", challenge, state: null } });
});
test("assistant ou retour inconnu : on ne renvoie personne nulle part", () => {
  for (const over of [
    { client_id: "https://pirate.example/client.json" }, { client_id: null }, { redirect_uri: null }, { redirect_uri: "https://pirate.example/" },
    { redirect_uri: `${CLIENTS.claude.redirect}/` }, { redirect_uri: `${CLIENTS.claude.redirect}?x=1` }, { redirect_uri: CLIENTS.chatgpt.redirect }, { client_id: "__proto__" },
  ]) assert.equal(parseAuthorize(ask(over), resource), null, JSON.stringify(over));
});
test("demande mal formée : refusée chez l'assistant", () => {
  for (const [over, error] of [
    [{ response_type: "token" }, "unsupported_response_type"], [{ resource: "https://autre.test/mcp" }, "invalid_target"],
    [{ code_challenge_method: "plain" }, "invalid_request"], [{ code_challenge: null }, "invalid_request"], [{ code_challenge: "court" }, "invalid_request"], [{ state: "x".repeat(2001) }, "invalid_request"],
  ]) assert.equal(parseAuthorize(ask(over), resource).error, error, JSON.stringify(over));
});
test("cookie de la demande : relu, jamais cru", () => {
  const p = { client: "chatgpt", challenge, state: "é&=" };
  assert.deepEqual(readPending(packPending(p)), p);
  for (const bad of [undefined, "", "%%%", packPending({ ...p, client: "pirate" }), packPending({ ...p, challenge: "x" }), packPending(null)]) assert.equal(readPending(bad), null);
});
test("retour chez l'assistant", () => {
  const u = new URL(backTo("claude", "https://klubo.test", "a&b=c", { code: "xyz" }));
  assert.equal(u.origin + u.pathname, CLIENTS.claude.redirect);
  assert.deepEqual(Object.fromEntries(u.searchParams), { code: "xyz", state: "a&b=c", iss: "https://klubo.test" });
  assert.equal(new URL(backTo("claude", "https://klubo.test", null, { error: "access_denied" })).searchParams.has("state"), false);
});
test("PKCE et empreintes", () => {
  assert.equal(challengeOf("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"); // exemple de la RFC 7636
  assert.equal(VERIFIER.test("a".repeat(42)), false);
  assert.match(sha256("x"), /^[0-9a-f]{64}$/);
});
