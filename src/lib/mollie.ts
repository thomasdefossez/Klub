import "server-only";
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { adminClient } from "@/lib/supabase/admin";
import { isEditor } from "@/lib/editor";
import { stripeLive } from "@/lib/server-env";
import type { MolliePayment } from "@/lib/mollie-rules";

// Mollie Connect : chaque média relie son propre compte (OAuth) et encaisse sous son nom. Klubo ne touche jamais l'argent.
// Documentation : https://docs.mollie.com/docs/connect-overview. Test ou réel : c'est MOLLIE_LIVE qui le décide, pas les clés.
const HOST = "https://api.mollie.com";
const id = () => (process.env.MOLLIE_CLIENT_ID ?? "").trim();
const secret = () => (process.env.MOLLIE_CLIENT_SECRET ?? "").trim();
export const mollieConfigured = () => id().length > 0 && secret().length > 0;
export const mollieLive = () => process.env.MOLLIE_LIVE === "1";
/** Ouvert à tous les médias avec MOLLIE_LIVE=1. En test, seul l'éditeur de Klubo le voit, dans son propre espace média. */
export const mollieOpen = async () => mollieConfigured() && (mollieLive() || (await isEditor()));

export const mollieRedirectUri = () => `${env().NEXT_PUBLIC_SITE_URL}/api/mollie/callback`;
// Le strict nécessaire. En ajouter une oblige chaque média à redonner son accord.
const SCOPES = "payments.read payments.write customers.read customers.write mandates.read mandates.write organizations.read profiles.read onboarding.read";

export class MollieError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
/** Compte absent, relié dans l'autre mode, ou accès retiré chez Mollie */
export class MollieNotConnected extends Error {}

const check = <T>({ data, error }: { data: T; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data;
};

// ===== Jetons =====
// Chiffrés avec une clé tirée du secret de l'application : une copie de la base ne suffit pas à s'en servir.
type Tokens = { access: string; refresh: string; until: number };
const key = (use: string) => Buffer.from(hkdfSync("sha256", secret(), "klubo", use, 32));
function seal(tenantId: string, t: Tokens) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key("mollie-tokens"), iv).setAAD(Buffer.from(tenantId));
  const body = Buffer.concat([c.update(JSON.stringify(t), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
function unseal(tenantId: string, s: string): Tokens | null {
  try {
    const b = Buffer.from(s, "base64");
    const d = createDecipheriv("aes-256-gcm", key("mollie-tokens"), b.subarray(0, 12)).setAAD(Buffer.from(tenantId)).setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8")) as Tokens;
  } catch {
    return null; // secret de l'application changé : le média doit relier son compte de nouveau
  }
}

async function tokens(params: Record<string, string>, old?: string): Promise<Tokens> {
  const res = await fetch(`${HOST}/oauth2/tokens`, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(15000),
    headers: { Accept: "application/json", Authorization: `Basic ${Buffer.from(`${id()}:${secret()}`).toString("base64")}` },
    body: new URLSearchParams(params),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
  const refresh = j.refresh_token ?? old;
  if (!res.ok || !j.access_token || !refresh) throw new MollieError(res.status, j.error ?? "token");
  return { access: j.access_token, refresh, until: Date.now() + ((j.expires_in ?? 3600) - 120) * 1000 };
}

// ===== Appels =====
type Call = { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: Record<string, unknown>; idempotencyKey?: string };
async function call<T>(token: string, path: string, init: Call = {}): Promise<T> {
  const res = await fetch(`${HOST}/v2${path}`, {
    method: init.method ?? "GET", cache: "no-store", signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: `Bearer ${token}`, Accept: "application/hal+json",
      ...(init.body && { "Content-Type": "application/json" }), ...(init.idempotencyKey && { "Idempotency-Key": init.idempotencyKey }),
    },
    ...(init.body && { body: JSON.stringify(init.body) }),
  });
  if (res.status === 204) return undefined as T;
  const j = (await res.json().catch(() => null)) as (T & { title?: string; field?: string }) | null;
  // Jamais le détail renvoyé par Mollie : il peut répéter une donnée de l'abonné
  if (!res.ok || !j) throw new MollieError(res.status, [j?.title ?? `HTTP ${res.status}`, j?.field].filter(Boolean).join(" · "));
  return j;
}

type Account = { tenant_id: string; profile_id: string; live: boolean; broken: boolean; secrets: string };
export type Mollie = {
  live: boolean;
  get: <T>(path: string, query?: Record<string, string>) => Promise<T>;
  createCustomer: (p: { name: string; email: string; locale: string }) => Promise<{ id: string }>;
  deleteCustomer: (customer: string) => Promise<void>;
  createPayment: (p: Record<string, unknown>, idempotencyKey: string) => Promise<MolliePayment>;
  payment: (paymentId: string) => Promise<MolliePayment>;
};

/** Accès au compte Mollie d'un média. Lève MollieNotConnected s'il faut le relier. */
export async function mollieFor(tenantId: string): Promise<Mollie> {
  if (!mollieConfigured()) throw new MollieNotConnected();
  const db = adminClient();
  const a = check(await db.from("mollie_accounts").select("tenant_id, profile_id, live, broken, secrets").eq("tenant_id", tenantId).maybeSingle()) as Account | null;
  if (!a || a.broken || a.live !== mollieLive()) throw new MollieNotConnected();
  let t = unseal(tenantId, a.secrets);
  const lost = async () => {
    check(await db.from("mollie_accounts").update({ broken: true } as never).eq("tenant_id", tenantId).eq("secrets", a.secrets));
    return new MollieNotConnected();
  };
  if (!t) throw await lost();
  if (t.until <= Date.now()) {
    try {
      t = await tokens({ grant_type: "refresh_token", refresh_token: t.refresh }, t.refresh);
    } catch (e) {
      // Accord retiré par le média. Une panne, ou nos propres clés refusées (401), n'est pas de son fait.
      if (e instanceof MollieError && e.message === "invalid_grant") throw await lost();
      throw e;
    }
    check(await db.from("mollie_accounts").update({ secrets: seal(tenantId, t) } as never).eq("tenant_id", tenantId).eq("secrets", a.secrets));
  }
  const { access } = t;
  const mode = a.live ? {} : { testmode: true };
  const get = <T>(path: string, query: Record<string, string> = {}) => {
    const q = new URLSearchParams({ ...query, ...(!a.live && path !== "/onboarding/me" && { testmode: "true" }) }).toString(); // l'entreprise n'a pas de mode test
    return call<T>(access, q ? `${path}?${q}` : path);
  };
  return {
    live: a.live,
    get,
    createCustomer: (p) => call(access, "/customers", { method: "POST", body: { ...p, ...mode } }),
    deleteCustomer: async (customer) => {
      try {
        await call(access, `/customers/${encodeURIComponent(customer)}`, { method: "DELETE", body: { ...mode } });
      } catch (e) {
        if (!(e instanceof MollieError && (e.status === 404 || e.status === 410))) throw e; // déjà supprimé
      }
    },
    createPayment: (p, idempotencyKey) => call(access, "/payments", { method: "POST", body: { ...p, profileId: a.profile_id, ...mode }, idempotencyKey }),
    payment: (paymentId) => get(`/payments/${encodeURIComponent(paymentId)}`),
  };
}

// ===== Connexion d'un média =====
export function mollieAuthorizeUrl(state: string) {
  const u = new URL("https://my.mollie.com/oauth2/authorize");
  u.search = new URLSearchParams({ client_id: id(), redirect_uri: mollieRedirectUri(), state, scope: SCOPES, response_type: "code", approval_prompt: "auto" }).toString();
  return u.toString();
}

export type MollieConnectResult = "ok" | "noProfile" | "other";
/** Retour de Mollie : échange le code (valable 30 secondes), puis enregistre le compte relié. */
export async function connectMollie(tenantId: string, code: string): Promise<MollieConnectResult> {
  const t = await tokens({ grant_type: "authorization_code", code, redirect_uri: mollieRedirectUri() });
  const [org, profiles, onboarding] = await Promise.all([
    call<{ id: string; name: string }>(t.access, "/organizations/me"),
    call<{ _embedded: { profiles: { id: string; name: string; status?: string }[] } }>(t.access, "/profiles?limit=50"),
    call<{ canReceivePayments: boolean }>(t.access, "/onboarding/me"),
  ]);
  const usable = profiles._embedded.profiles.filter((p) => p.status !== "blocked");
  const profile = usable.find((p) => p.status === "verified") ?? usable[0];
  if (!profile) return "noProfile";
  const saved = check(await adminClient().rpc("mollie_connect", {
    p_tenant: tenantId, p_org: org.id, p_profile: profile.id, p_name: usable.length > 1 ? `${org.name} (${profile.name})` : org.name,
    p_live: mollieLive(), p_can_receive: onboarding.canReceivePayments === true, p_secrets: seal(tenantId, t),
  } as never)) as unknown as boolean;
  return saved ? "ok" : "other";
}

/** Relit chez Mollie si l'entreprise est acceptée. Une panne ne change rien. */
export async function refreshMollie(tenantId: string): Promise<void> {
  try {
    const m = await mollieFor(tenantId);
    const o = await m.get<{ canReceivePayments: boolean }>("/onboarding/me");
    check(await adminClient().from("mollie_accounts").update({ can_receive: o.canReceivePayments === true } as never).eq("tenant_id", tenantId));
  } catch (e) {
    if (!(e instanceof MollieNotConnected)) console.error("mollie: status not refreshed", e instanceof Error ? e.message : "unknown");
  }
}

export type MollieState = { name: string; live: boolean; canReceive: boolean; broken: boolean; ready: boolean };
/** État du compte Mollie d'un média, ou `null` s'il n'en a pas dans le mode actuel. */
export async function mollieState(tenantId: string): Promise<MollieState | null> {
  if (!mollieConfigured()) return null;
  const a = check(await adminClient().from("mollie_accounts").select("name, live, can_receive, broken").eq("tenant_id", tenantId).maybeSingle()) as { name: string; live: boolean; can_receive: boolean; broken: boolean } | null;
  if (!a || a.live !== mollieLive()) return null;
  return { name: a.name, live: a.live, canReceive: a.can_receive, broken: a.broken, ready: !a.broken && (a.can_receive || !a.live) };
}

export type Seller = { provider: "stripe" | "mollie"; open: boolean };
/** Chez qui arrivent les nouveaux abonnés d'un média, et s'il peut encaisser. */
export async function sellerOf(tenantId: string): Promise<Seller> {
  const db = adminClient();
  const [{ data: t }, { data: s }] = await Promise.all([
    db.from("tenants").select("pay_provider").eq("id", tenantId).maybeSingle(),
    db.from("stripe_accounts").select("charges_enabled").eq("tenant_id", tenantId).eq("livemode", stripeLive()).maybeSingle(),
  ]);
  if ((t as { pay_provider: string } | null)?.pay_provider === "mollie") return { provider: "mollie", open: !!(await mollieState(tenantId))?.ready };
  return { provider: "stripe", open: !!(s as { charges_enabled: boolean } | null)?.charges_enabled };
}

// ===== Webhook =====
// Mollie n'envoie qu'un identifiant de paiement, sans signature : l'adresse elle-même est signée, et l'état est toujours relu chez Mollie.
const sign = (tenantId: string, chargeId: string) => createHmac("sha256", key("mollie-webhook")).update(`${tenantId}.${chargeId}`).digest("base64url");
export const mollieWebhookUrl = (tenantId: string, chargeId: string) =>
  `${env().NEXT_PUBLIC_SITE_URL}/api/webhooks/mollie?${new URLSearchParams({ t: tenantId, c: chargeId, s: sign(tenantId, chargeId) })}`;
export function validWebhook(tenantId: string, chargeId: string, signature: string) {
  const a = Buffer.from(sign(tenantId, chargeId)), b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
