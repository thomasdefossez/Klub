import "server-only";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { env } from "@/lib/env";
import { isEditor } from "@/lib/editor";
import type { PayPalSubscription, PayPalTransaction, planBody } from "@/lib/paypal-rules";
import { serverEnv } from "@/lib/server-env";
import { adminClient } from "@/lib/supabase/admin";

// PayPal : chaque média crée une application dans son propre compte et colle ses deux clés. L'argent va chez lui, Klubo ne le touche jamais.
// L'offre de PayPal pour les plateformes éviterait ce copier-coller, mais demande un accord commercial de PayPal.
// Documentation : https://developer.paypal.com/docs/subscriptions/. Test ou réel : c'est PAYPAL_LIVE qui le décide.
export const paypalLive = () => process.env.PAYPAL_LIVE === "1";
const host = () => (paypalLive() ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com");
/** Ouvert à tous les médias avec PAYPAL_LIVE=1. En test, seul l'éditeur de Klubo le voit, dans son propre espace média. */
export const paypalOpen = async () => paypalLive() || (await isEditor());
export const paypalKeysUrl = () => `https://developer.paypal.com/dashboard/applications/${paypalLive() ? "live" : "sandbox"}`;

/** Page de PayPal où l'abonné change le moyen de paiement de ses prélèvements */
export const paypalAutopayUrl = () => `https://www.${paypalLive() ? "" : "sandbox."}paypal.com/myaccount/autopay/`;

export class PayPalError extends Error {
  /** `issue` : code de PayPal, comme SUBSCRIPTION_STATUS_INVALID */
  constructor(readonly status: number, readonly issue: string) { super(`${status} ${issue}`); }
}
/** Compte absent, relié dans l'autre mode, ou clés refusées */
export class PayPalNotConnected extends Error {}

const check = <T>({ data, error }: { data: T; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data;
};

// ===== Clé secrète du média =====
// Chiffrée avec une clé tirée de la clé serveur Supabase : une copie de la base ne suffit pas à s'en servir.
// Changer cette clé serveur oblige donc chaque média à recoller les siennes.
const key = () => Buffer.from(hkdfSync("sha256", serverEnv("SUPABASE_SECRET_KEY"), "klubo", "paypal-keys-v1", 32));
function seal(tenantId: string, secret: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv).setAAD(Buffer.from(tenantId));
  const body = Buffer.concat([c.update(secret, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
function unseal(tenantId: string, s: string): string | null {
  try {
    const b = Buffer.from(s, "base64");
    const d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12)).setAAD(Buffer.from(tenantId)).setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// ===== Appels =====
type Failure = { name?: string; error?: string; details?: { issue?: string }[] } | null;
async function read<T>(res: Response): Promise<T> {
  if (res.ok) return (res.status === 204 ? undefined : await res.json().catch(() => undefined)) as T;
  const j = (await res.json().catch(() => null)) as Failure;
  // Jamais le message de PayPal : il peut répéter une donnée de l'abonné
  throw new PayPalError(res.status, j?.details?.[0]?.issue ?? j?.name ?? j?.error ?? "HTTP");
}

const tokens = new Map<string, { access: string; until: number }>(); // en mémoire seulement
async function accessToken(clientId: string, secret: string): Promise<string> {
  const id = createHash("sha256").update(`${host()}:${clientId}:${secret}`).digest("hex");
  const known = tokens.get(id);
  if (known && known.until > Date.now()) return known.access;
  const res = await fetch(`${host()}/v1/oauth2/token`, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(15000),
    headers: { Accept: "application/json", Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}` },
    body: new URLSearchParams({ grant_type: "client_credentials" }),
  });
  const j = await read<{ access_token: string; expires_in: number }>(res);
  tokens.set(id, { access: j.access_token, until: Date.now() + (j.expires_in - 120) * 1000 });
  return j.access_token;
}

type Send = { body?: unknown; raw?: string; requestId?: string; method?: "GET" | "POST" };
export type PayPal = {
  live: boolean;
  productId: string;
  createPlan: (body: ReturnType<typeof planBody>, requestId: string) => Promise<{ id: string }>;
  subscribe: (body: Record<string, unknown>, requestId: string) => Promise<{ id: string; links?: { href: string; rel: string }[] }>;
  subscription: (id: string) => Promise<PayPalSubscription>;
  transactions: (id: string, from: Date) => Promise<PayPalTransaction[]>;
  /** Décision sur un abonnement : cancel, suspend, activate */
  act: (id: string, what: "cancel" | "suspend" | "activate", reason: string) => Promise<void>;
  capture: (id: string, amount: { currency_code: string; value: string }, requestId: string) => Promise<void>;
  revise: (id: string, body: Record<string, unknown>) => Promise<{ links?: { href: string; rel: string }[] }>;
  verified: (headers: Headers, raw: string) => Promise<boolean>;
};

function client(access: string, live: boolean, productId: string, webhookId: string): PayPal {
  const call = async <T>(path: string, { body, raw, requestId, method = body || raw ? "POST" : "GET" }: Send = {}) =>
    read<T>(await fetch(`${host()}${path}`, {
      method, cache: "no-store", signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${access}`, Accept: "application/json", "Content-Type": "application/json", Prefer: "return=representation", ...(requestId && { "PayPal-Request-Id": requestId }) },
      ...((body || raw) && { body: raw ?? JSON.stringify(body) }),
    }));
  const sub = (id: string) => `/v1/billing/subscriptions/${encodeURIComponent(id)}`;
  return {
    live, productId,
    createPlan: (body, requestId) => call("/v1/billing/plans", { body, requestId }),
    subscribe: (body, requestId) => call("/v1/billing/subscriptions", { body, requestId }),
    subscription: (id) => call(sub(id)),
    transactions: async (id, from) => {
      const q = new URLSearchParams({ start_time: from.toISOString(), end_time: new Date().toISOString() });
      return (await call<{ transactions?: PayPalTransaction[] }>(`${sub(id)}/transactions?${q}`)).transactions ?? [];
    },
    act: (id, what, reason) => call(`${sub(id)}/${what}`, { body: { reason } }),
    capture: (id, amount, requestId) => call(`${sub(id)}/capture`, { body: { note: "Outstanding balance", capture_type: "OUTSTANDING_BALANCE", amount }, requestId }),
    revise: (id, body) => call(`${sub(id)}/revise`, { body }),
    verified: async (h, raw) => {
      const proof = {
        auth_algo: h.get("paypal-auth-algo"), cert_url: h.get("paypal-cert-url"), transmission_id: h.get("paypal-transmission-id"),
        transmission_sig: h.get("paypal-transmission-sig"), transmission_time: h.get("paypal-transmission-time"), webhook_id: webhookId,
      };
      if (Object.values(proof).some((v) => !v)) return false;
      // L'événement repart tel qu'il est arrivé : réécrit, sa signature ne serait plus la bonne
      const r = await call<{ verification_status: string }>("/v1/notifications/verify-webhook-signature", { raw: `${JSON.stringify(proof).slice(0, -1)},"webhook_event":${raw}}` });
      return r.verification_status === "SUCCESS";
    },
  };
}

type Account = { client_id: string; live: boolean; broken: boolean; product_id: string; webhook_id: string; secrets: string };
/** Accès au compte PayPal d'un média. Lève PayPalNotConnected s'il faut recoller les clés. */
export async function paypalFor(tenantId: string): Promise<PayPal> {
  const db = adminClient();
  const a = check(await db.from("paypal_accounts").select("client_id, live, broken, product_id, webhook_id, secrets").eq("tenant_id", tenantId).maybeSingle()) as Account | null;
  if (!a || a.broken || a.live !== paypalLive()) throw new PayPalNotConnected();
  const secret = unseal(tenantId, a.secrets);
  try {
    if (!secret) throw new PayPalError(401, "secret");
    return client(await accessToken(a.client_id, secret), a.live, a.product_id, a.webhook_id);
  } catch (e) {
    // Application supprimée ou clé changée chez PayPal. Une panne, elle, ne change rien.
    if (!(e instanceof PayPalError && e.status === 401)) throw e;
    check(await db.from("paypal_accounts").update({ broken: true } as never).eq("tenant_id", tenantId).eq("secrets", a.secrets));
    throw new PayPalNotConnected();
  }
}

// ===== Connexion d'un média =====
const EVENTS = [
  "BILLING.SUBSCRIPTION.ACTIVATED", "BILLING.SUBSCRIPTION.UPDATED", "BILLING.SUBSCRIPTION.EXPIRED", "BILLING.SUBSCRIPTION.CANCELLED",
  "BILLING.SUBSCRIPTION.SUSPENDED", "BILLING.SUBSCRIPTION.PAYMENT.FAILED", "PAYMENT.SALE.COMPLETED", "PAYMENT.SALE.REFUNDED", "PAYMENT.SALE.REVERSED",
];

export type PayPalConnectResult = "ok" | "refused" | "noSubscriptions" | "other";
/** Essaie les clés, prépare le compte (produit, adresse d'appel), puis enregistre. Rien n'est gardé si une étape échoue. */
export async function connectPayPal(tenant: { id: string; name: string }, clientId: string, secret: string): Promise<PayPalConnectResult> {
  const db = adminClient();
  let access: string;
  try {
    access = await accessToken(clientId, secret);
  } catch (e) {
    if (e instanceof PayPalError && e.status < 500 && e.status !== 429) return "refused";
    throw e;
  }
  const post = <T>(path: string, body?: unknown) => fetch(`${host()}${path}`, {
    method: body ? "POST" : "GET", cache: "no-store", signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}),
  }).then((r) => read<T>(r));

  // Des abonnés paient déjà par PayPal : ces clés doivent ouvrir le même compte, sinon leurs abonnements seraient perdus de vue
  const running = check(await db.from("paypal_subscriptions").select("paypal_id").eq("tenant_id", tenant.id).eq("live", paypalLive()).in("status", ["active", "late", "unpaid", "paused"]).not("paypal_id", "is", null).limit(1).maybeSingle()) as { paypal_id: string } | null;
  let productId: string;
  try {
    if (running) await post(`/v1/billing/subscriptions/${encodeURIComponent(running.paypal_id)}`);
    const old = check(await db.from("paypal_accounts").select("client_id, live, product_id").eq("tenant_id", tenant.id).maybeSingle()) as { client_id: string; live: boolean; product_id: string } | null;
    productId = old && old.live === paypalLive() && (running || old.client_id === clientId) ? old.product_id
      : (await post<{ id: string }>("/v1/catalogs/products", { name: tenant.name.slice(0, 127), type: "DIGITAL" })).id;
  } catch (e) {
    if (e instanceof PayPalError && (e.status === 403 || e.status === 404)) return running && e.status === 404 ? "other" : "noSubscriptions";
    throw e;
  }

  const url = `${env().NEXT_PUBLIC_SITE_URL}/api/webhooks/paypal/${tenant.id}`;
  const hooks = await post<{ webhooks?: { id: string; url: string }[] }>("/v1/notifications/webhooks");
  const webhookId = hooks.webhooks?.find((w) => w.url === url)?.id ?? (await post<{ id: string }>("/v1/notifications/webhooks", { url, event_types: EVENTS.map((name) => ({ name })) })).id;

  const saved = check(await db.rpc("paypal_connect", {
    p_tenant: tenant.id, p_client: clientId, p_product: productId, p_webhook: webhookId, p_live: paypalLive(), p_secrets: seal(tenant.id, secret),
  } as never)) as unknown as boolean;
  return saved ? "ok" : "other";
}

export type PayPalStatus = { enabled: boolean; broken: boolean; ready: boolean };
/** État du compte PayPal d'un média, ou `null` s'il n'en a pas dans le mode actuel. */
export async function paypalStatus(tenantId: string): Promise<PayPalStatus | null> {
  const { data, error } = await adminClient().from("paypal_accounts").select("live, enabled, broken").eq("tenant_id", tenantId).maybeSingle();
  if (error) {
    console.error("paypal: status unavailable", error.code); // le paiement par carte, lui, continue
    return null;
  }
  const a = data as { live: boolean; enabled: boolean; broken: boolean } | null;
  return a && a.live === paypalLive() ? { enabled: a.enabled, broken: a.broken, ready: a.enabled && !a.broken } : null;
}
