import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { env } from "@/lib/env";
import { isEditor } from "@/lib/editor";
import type { StancerCard, StancerIntent, StancerPayment } from "@/lib/stancer-rules";
import { serverEnv } from "@/lib/server-env";
import { adminClient } from "@/lib/supabase/admin";

// Stancer : chaque média colle la clé privée de son propre compte. L'argent va chez lui, Klubo ne le touche jamais.
// Stancer ne propose pas de relier un compte en un clic. Documentation : https://docs.stancer.com/en/API.html
// Test ou réel : c'est STANCER_LIVE qui le décide, et la clé doit être du même mode.
const HOST = "https://api.stancer.com/v2";
export const stancerLive = () => process.env.STANCER_LIVE === "1";
/** Ouvert à tous les médias avec STANCER_LIVE=1. En test, seul l'éditeur de Klubo le voit, dans son propre espace média. */
export const stancerOpen = async () => stancerLive() || (await isEditor());

export class StancerError extends Error {
  constructor(readonly status: number) { super(`HTTP ${status}`); }
}
/** Compte absent, relié dans l'autre mode, ou clé refusée */
export class StancerNotConnected extends Error {}

const check = <T>({ data, error }: { data: T; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data;
};

// ===== Clé du média =====
// Chiffrée avec une clé tirée de la clé serveur Supabase : une copie de la base ne suffit pas à s'en servir.
// Changer cette clé serveur oblige donc chaque média à recoller la sienne.
type Secrets = { key: string; hook: string | null };
const cipherKey = () => Buffer.from(hkdfSync("sha256", serverEnv("SUPABASE_SECRET_KEY"), "klubo", "stancer-keys-v1", 32));
function seal(tenantId: string, s: Secrets) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", cipherKey(), iv).setAAD(Buffer.from(tenantId));
  const body = Buffer.concat([c.update(JSON.stringify(s), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
function unseal(tenantId: string, s: string): Secrets | null {
  try {
    const b = Buffer.from(s, "base64");
    const d = createDecipheriv("aes-256-gcm", cipherKey(), b.subarray(0, 12)).setAAD(Buffer.from(tenantId)).setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8")) as Secrets;
  } catch {
    return null;
  }
}

// ===== Appels =====
type Send = { method?: "GET" | "POST" | "DELETE"; body?: Record<string, unknown>; idempotencyKey?: string };
async function call<T>(key: string, path: string, { body, idempotencyKey, method = body ? "POST" : "GET" }: Send = {}): Promise<T> {
  const res = await fetch(`${HOST}${path}`, {
    method, cache: "no-store", signal: AbortSignal.timeout(20000),
    headers: {
      Authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}`, Accept: "application/json",
      ...(body && { "Content-Type": "application/json" }), ...(idempotencyKey && { "Idempotency-Key": idempotencyKey }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new StancerError(res.status); // jamais le message de Stancer : il peut répéter une donnée de l'abonné
  return (res.status === 204 ? undefined : await res.json()) as T;
}
const gone = (e: unknown) => e instanceof StancerError && (e.status === 404 || e.status === 410);
const at = (kind: string, id: string) => `/${kind}/${encodeURIComponent(id)}`;

export type Stancer = {
  live: boolean;
  hook: string | null;
  createCustomer: (body: Record<string, unknown>) => Promise<{ id: string }>;
  createIntent: (body: Record<string, unknown>, idempotencyKey: string) => Promise<StancerIntent>;
  createPayment: (body: Record<string, unknown>, idempotencyKey: string) => Promise<StancerPayment>;
  intent: (id: string) => Promise<StancerIntent>;
  payment: (id: string) => Promise<StancerPayment>;
  /** `null` : carte supprimée chez Stancer */
  card: (id: string) => Promise<StancerCard | null>;
  refunds: (paymentId: string) => Promise<{ amount: number; status?: string | null }[]>;
  intentsOf: (orderId: string) => Promise<StancerIntent[]>;
  paymentsOf: (uniqueId: string) => Promise<StancerPayment[]>;
  disputesSince: (seconds: number) => Promise<{ payment?: string | { id: string } | null; payment_intent?: string | { id: string } | null; status?: string | null }[]>;
  remove: (kind: "cards" | "customers", id: string) => Promise<void>;
};

function client(key: string, live: boolean, hook: string | null, lost: () => Promise<Error>): Stancer {
  const api = async <T>(path: string, send?: Send) => {
    try {
      return await call<T>(key, path, send);
    } catch (e) {
      if (e instanceof StancerError && e.status === 401) throw await lost(); // clé supprimée chez Stancer
      throw e;
    }
  };
  const list = async <T>(kind: string, query: Record<string, string>): Promise<T[]> =>
    ((await api<Record<string, T[] | undefined>>(`/${kind}/?${new URLSearchParams({ limit: "100", ...query })}`)) ?? {})[kind] ?? [];
  return {
    live, hook,
    createCustomer: (body) => api("/customers/", { body }),
    createIntent: (body, idempotencyKey) => api("/payment_intents/", { body, idempotencyKey }),
    createPayment: (body, idempotencyKey) => api("/payments/", { body, idempotencyKey }),
    intent: (id) => api(at("payment_intents", id)),
    payment: (id) => api(at("payments", id)),
    card: async (id) => {
      try {
        const c = await api<StancerCard>(at("cards", id));
        return c.deleted ? null : c;
      } catch (e) {
        if (gone(e)) return null;
        throw e;
      }
    },
    refunds: async (id) => {
      const r = await api<{ refunds?: { amount: number; status?: string }[] } | { amount: number; status?: string }[]>(`${at("payments", id)}/refunds`);
      return Array.isArray(r) ? r : (r?.refunds ?? []);
    },
    intentsOf: (orderId) => list("payment_intents", { order_id: orderId }),
    paymentsOf: (uniqueId) => list("payments", { unique_id: uniqueId }),
    disputesSince: (seconds) => list("disputes", { created: String(seconds) }),
    remove: async (kind, id) => {
      try {
        await api(at(kind, id), { method: "DELETE" });
      } catch (e) {
        if (!gone(e)) throw e; // déjà supprimé
      }
    },
  };
}

type Account = { live: boolean; broken: boolean; secrets: string };
/** Accès au compte Stancer d'un média. Lève StancerNotConnected s'il faut recoller la clé. */
export async function stancerFor(tenantId: string): Promise<Stancer> {
  const db = adminClient();
  const a = check(await db.from("stancer_accounts").select("live, broken, secrets").eq("tenant_id", tenantId).maybeSingle()) as Account | null;
  if (!a || a.broken || a.live !== stancerLive()) throw new StancerNotConnected();
  const lost = async () => {
    check(await db.from("stancer_accounts").update({ broken: true } as never).eq("tenant_id", tenantId).eq("secrets", a.secrets));
    return new StancerNotConnected();
  };
  const s = unseal(tenantId, a.secrets);
  if (!s) throw await lost();
  return client(s.key, a.live, s.hook, lost);
}

// ===== Connexion d'un média =====
type Hook = { id: string; url?: string; secret?: string | null; enabled?: boolean };
/** Adresse d'appel du média chez Stancer. Sans elle, Klubo marche encore : le retour du lecteur et le passage quotidien suffisent. */
async function ensureHook(key: string, tenantId: string): Promise<Hook | null> {
  const url = `${env().NEXT_PUBLIC_SITE_URL}/api/webhooks/stancer/${tenantId}`;
  try {
    const known = (await call<{ webhook_endpoints?: Hook[] }>(key, "/webhooks/?limit=100"))?.webhook_endpoints?.find((w) => w.url === url && w.secret && w.enabled !== false);
    const hook = known ?? (await call<Hook>(key, "/webhooks/", { body: { url } }));
    return hook.secret ? hook : null;
  } catch (e) {
    console.error("stancer: webhook not created", e instanceof Error ? e.message : "unknown");
    return null;
  }
}

export type StancerConnectResult = "ok" | "refused" | "other";
/** Essaie la clé, crée l'adresse d'appel, puis enregistre. Rien n'est gardé si la clé est refusée. */
export async function connectStancer(tenantId: string, key: string): Promise<StancerConnectResult> {
  const db = adminClient();
  try {
    await call(key, "/payment_intents/?limit=1");
  } catch (e) {
    if (e instanceof StancerError && (e.status === 401 || e.status === 403)) return "refused";
    throw e;
  }
  // Des abonnés paient déjà par Stancer : cette clé doit ouvrir le même compte, sinon leurs cartes seraient introuvables
  const running = check(await db.from("stancer_subscriptions").select("card_id").eq("tenant_id", tenantId).eq("live", stancerLive()).in("status", ["active", "late", "paused"]).not("card_id", "is", null).order("created_at", { ascending: false }).limit(5)) as unknown as { card_id: string }[];
  let same = !running.length;
  for (const { card_id } of running) {
    try {
      await call(key, at("cards", card_id));
      same = true; // une seule suffit : les autres ont pu être supprimées chez Stancer
      break;
    } catch (e) {
      if (!gone(e) && !(e instanceof StancerError && e.status === 403)) throw e;
    }
  }
  if (!same) return "other";
  const hook = await ensureHook(key, tenantId);
  const saved = check(await db.rpc("stancer_connect", { p_tenant: tenantId, p_webhook: hook?.id ?? null, p_live: stancerLive(), p_secrets: seal(tenantId, { key, hook: hook?.secret ?? null }) } as never)) as unknown as boolean;
  return saved ? "ok" : "other";
}

export type StancerStatus = { enabled: boolean; broken: boolean; ready: boolean };
/** État du compte Stancer d'un média, ou `null` s'il n'en a pas dans le mode actuel. */
export async function stancerStatus(tenantId: string): Promise<StancerStatus | null> {
  const { data, error } = await adminClient().from("stancer_accounts").select("live, enabled, broken").eq("tenant_id", tenantId).maybeSingle();
  if (error) {
    console.error("stancer: status unavailable", error.code); // les autres moyens de paiement, eux, continuent
    return null;
  }
  const a = data as { live: boolean; enabled: boolean; broken: boolean } | null;
  return a && a.live === stancerLive() ? { enabled: a.enabled, broken: a.broken, ready: a.enabled && !a.broken } : null;
}
