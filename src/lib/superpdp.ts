import "server-only";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { env } from "@/lib/env";
import { adminClient } from "@/lib/supabase/admin";
import { isEditor } from "@/lib/editor";
import { nextStatus, type InvoiceStatus } from "@/lib/einvoice-rules";

// Super PDP, plateforme agréée de facturation électronique. Chaque média relie son propre compte (OAuth) et facture sous son nom.
// Documentation : https://www.superpdp.tech/documentation. Bac à sable ou réel : c'est l'application OAuth (les deux clés) qui le décide.
const HOST = "https://api.superpdp.tech";
const API = `${HOST}/v1.beta`;
const id = () => process.env.SUPERPDP_CLIENT_ID ?? "";
const secret = () => process.env.SUPERPDP_CLIENT_SECRET ?? "";
export const superpdpConfigured = () => id().length > 0 && secret().length > 0;
/** Ouvert à tous les médias avec SUPERPDP_OPEN=1. D'ici là, seul l'éditeur de Klubo voit la fonction, dans son propre espace média. */
export const superpdpOpen = async () => superpdpConfigured() && (process.env.SUPERPDP_OPEN === "1" || (await isEditor()));

export const redirectUri = () => `${env().NEXT_PUBLIC_SITE_URL}/api/superpdp/callback`;

export class SuperPdpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export class NotConnected extends Error {}

const check = <T>({ data, error }: { data: T; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data;
};

// ===== Jetons =====
// Chiffrés avec une clé tirée du secret de l'application : une copie de la base ne suffit pas à s'en servir.
type Tokens = { access: string; refresh: string; until: number };
const key = () => Buffer.from(hkdfSync("sha256", secret(), "klubo", "superpdp-tokens", 32));
function seal(tenantId: string, t: Tokens) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv).setAAD(Buffer.from(tenantId));
  const body = Buffer.concat([c.update(JSON.stringify(t), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
function unseal(tenantId: string, s: string): Tokens | null {
  try {
    const b = Buffer.from(s, "base64");
    const d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12)).setAAD(Buffer.from(tenantId)).setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8")) as Tokens;
  } catch {
    return null; // secret de l'application changé : le média doit relier son compte de nouveau
  }
}

async function oauth(path: "token" | "revoke", params: Record<string, string>) {
  return fetch(`${HOST}/oauth2/${path}`, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(15000),
    headers: { Accept: "application/json" },
    body: new URLSearchParams({ ...params, client_id: id(), client_secret: secret() }),
  });
}
async function tokens(params: Record<string, string>): Promise<Tokens> {
  const res = await oauth("token", params);
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !j.access_token || !j.refresh_token) throw new SuperPdpError(res.status, j.error ?? "token");
  return { access: j.access_token, refresh: j.refresh_token, until: Date.now() + ((j.expires_in ?? 1800) - 60) * 1000 };
}

const fresh = (t: Tokens | null) => !!t && t.until > Date.now();

async function accessToken(tenantId: string): Promise<string> {
  const db = adminClient();
  for (let i = 0; i < 12; i++) {
    const row = check(await db.from("superpdp_connections").select("secrets, broken").eq("tenant_id", tenantId).maybeSingle()) as { secrets: string; broken: boolean } | null;
    if (!row || row.broken) throw new NotConnected();
    const seen = unseal(tenantId, row.secrets);
    if (seen && fresh(seen)) return seen.access;
    // Le jeton de renouvellement change à chaque usage : un seul passage à la fois s'en sert, les autres attendent
    const claimed = check(await db.from("superpdp_connections").update({ renewing_until: new Date(Date.now() + 30_000).toISOString() } as never)
      .eq("tenant_id", tenantId).or(`renewing_until.is.null,renewing_until.lt.${new Date().toISOString()}`).select("secrets")) as unknown as { secrets: string }[];
    if (!claimed.length) { await new Promise((r) => setTimeout(r, 1500)); continue; }
    const save = async (v: object) => { check(await db.from("superpdp_connections").update({ renewing_until: null, ...v } as never).eq("tenant_id", tenantId)); };
    const old = unseal(tenantId, claimed[0]!.secrets);
    if (old && fresh(old)) { await save({}); return old.access; }
    try {
      if (!old) throw new SuperPdpError(400, "invalid_grant");
      const t = await tokens({ grant_type: "refresh_token", refresh_token: old.refresh });
      await save({ secrets: seal(tenantId, t) });
      return t.access;
    } catch (e) {
      const gone = e instanceof SuperPdpError && e.message === "invalid_grant";
      await save(gone ? { broken: true } : {});
      throw gone ? new NotConnected() : e;
    }
  }
  throw new Error("superpdp: token renewal busy");
}

// ===== Appels =====
async function call(token: string | null, path: string, init: { method?: string; type?: string; body?: BodyInit; timeout?: number } = {}): Promise<Response> {
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? "GET", body: init.body, cache: "no-store", signal: AbortSignal.timeout(init.timeout ?? 20000),
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(init.type && { "Content-Type": init.type }) },
  });
  if (res.ok) return res;
  const j = (await res.json().catch(() => null)) as { message?: string } | null;
  throw new SuperPdpError(res.status, j?.message ?? `HTTP ${res.status}`);
}

type Company = { env: "sandbox" | "production"; formal_name: string; number: string; address: string; postcode: string; city: string; country: string };

export function authorizeUrl(p: { state: string; verifier: string; email?: string; siren?: string | null }) {
  const u = new URL(`${HOST}/oauth2/authorize`);
  u.search = new URLSearchParams({
    response_type: "code", client_id: id(), redirect_uri: redirectUri(), state: p.state,
    code_challenge: createHash("sha256").update(p.verifier).digest("base64url"), code_challenge_method: "S256",
    ...(p.email && { login_hint: p.email }),
    // Pas en bac à sable : un vrai SIREN n'y correspond à aucune entreprise fictive
    ...(p.siren && process.env.SUPERPDP_OPEN === "1" && { superpdp_company_number: p.siren, superpdp_company_number_scheme: "fr_siren" }),
  }).toString();
  return u.toString();
}

export type ConnectResult = "ok" | "pending" | "mismatch";
/** Retour de Super PDP : échange le code, puis enregistre l'entreprise reliée. `siren` : celui saisi par le média, s'il l'a fait. */
export async function connect(tenantId: string, code: string, verifier: string, siren: string | null): Promise<ConnectResult> {
  const t = await tokens({ grant_type: "authorization_code", code, redirect_uri: redirectUri(), code_verifier: verifier });
  const session = (await (await call(t.access, "/oauth2_sessions/me")).json()) as { company_verification_status: string };
  if (session.company_verification_status !== "verified") return "pending"; // vérification d'entreprise en cours chez Super PDP
  const c = (await (await call(t.access, "/companies/me")).json()) as Company;
  if (c.env === "production" && siren && c.number !== siren) {
    await oauth("revoke", { token: t.refresh });
    return "mismatch";
  }
  check(await adminClient().from("superpdp_connections").upsert({
    tenant_id: tenantId, sandbox: c.env !== "production", company_name: c.formal_name, company_number: c.number,
    address: c.address, postcode: c.postcode, city: c.city, country: c.country,
    secrets: seal(tenantId, t), renewing_until: null, broken: false, last_event_id: 0, connected_at: new Date().toISOString(),
  } as never));
  return "ok";
}

export async function disconnect(tenantId: string) {
  const db = adminClient();
  const row = check(await db.from("superpdp_connections").select("secrets").eq("tenant_id", tenantId).maybeSingle()) as { secrets: string } | null;
  const t = row && unseal(tenantId, row.secrets);
  if (t) await oauth("revoke", { token: t.refresh }).catch(() => console.warn("superpdp: token not revoked"));
  check(await db.from("superpdp_connections").delete().eq("tenant_id", tenantId));
}

/** Adresse électronique d'émission : la première du compte, hors adresse technique de retour. */
async function ownAddress(token: string, fallback: string): Promise<string> {
  const j = (await (await call(token, "/directory_entries")).json()) as { data?: { identifier?: string }[] };
  const all = (j.data ?? []).map((e) => e.identifier ?? "").filter((v) => v.startsWith("0225:")).map((v) => v.slice(5));
  return all.find((v) => !v.endsWith("_replyto")) ?? all[0] ?? fallback;
}

type Report = { is_valid: boolean; error?: string; subreports: { failures: { message: string }[] }[] };
const failure = (r: Report | undefined) => r?.subreports.flatMap((s) => s.failures)[0]?.message ?? r?.error ?? "invalid";

type Seller = { company_name: string; company_number: string; address: string; postcode: string; city: string };
type NewInvoice = {
  id: string; tenantId: string; subscriberId: string; buyerName: string; totalCents: number; iban: string; dueOn: string;
  build: (seller: Seller, number: string, issuedOn: string, sellerAddress: string) => object;
};
export type SendResult = { ok: string } | { error: "busy" | "sent" | "uncertain" | "prefix" } | { error: "refused" | "address"; detail: string };

/** Une facture dont l'envoi a été coupé : partie ou non, Super PDP le sait. Vrai si la place est libre. */
async function settle(tenantId: string, token: string): Promise<boolean> {
  const db = adminClient();
  const row = check(await db.from("einvoices").select("id, created_at").eq("tenant_id", tenantId).eq("status", "sending").maybeSingle()) as { id: string; created_at: string } | null;
  if (!row) return true;
  if (Date.now() - Date.parse(row.created_at) < 120_000) return false; // sans doute encore en route
  const list = (await (await call(token, "/invoices?direction=out&order=desc&limit=200")).json()) as { data: { id: number; external_id?: string }[] };
  const found = list.data.find((x) => x.external_id === row.id);
  if (found) check(await db.from("einvoices").update({ status: "sent", superpdp_id: found.id } as never).eq("id", row.id).eq("status", "sending"));
  else check(await db.from("einvoices").delete().eq("id", row.id).eq("status", "sending"));
  return true;
}

export async function sendInvoice(p: NewInvoice): Promise<SendResult> {
  const db = adminClient();
  const token = await accessToken(p.tenantId);
  if (!(await settle(p.tenantId, token))) return { error: "busy" };
  const seller = check(await db.from("superpdp_connections").select("company_name, company_number, address, postcode, city").eq("tenant_id", p.tenantId).single()) as unknown as Seller;
  const from = await ownAddress(token, seller.company_number);

  const { data, error } = await db.rpc("einvoice_reserve", {
    p_id: p.id, p_tenant: p.tenantId, p_subscriber: p.subscriberId, p_buyer: p.buyerName, p_total: p.totalCents, p_iban: p.iban, p_due: p.dueOn,
  } as never);
  if (error?.message.includes("prefix taken") || error?.message.includes("einvoices_seller_number")) return { error: "prefix" }; // autre espace de la même entreprise
  if (error?.code === "23505") return { error: error.message.includes("one_sending") ? "busy" : "sent" };
  if (error) throw new Error(error.message);
  const { number, issued_on } = (data as unknown as { number: string; issued_on: string }[])[0]!;
  const release = async () => { check(await db.from("einvoices").delete().eq("id", p.id).eq("status", "sending")); };

  let pdf: Blob;
  try {
    // Contrôlée avant de partir : une facture envoyée ne s'efface plus
    const body = JSON.stringify(p.build(seller, number, issued_on, from));
    pdf = await (await call(token, "/invoices/convert?from=en16931&to=factur-x", { method: "POST", type: "application/json", body })).blob();
    const form = new FormData();
    form.set("file_name", pdf, `${number}.pdf`);
    const report = ((await (await call(token, "/validation_reports", { method: "POST", body: form })).json()) as { data: Report[] }).data[0];
    if (!report?.is_valid) { await release(); return { error: "refused", detail: failure(report) }; }
  } catch (e) {
    await release();
    if (e instanceof SuperPdpError && e.status < 500) return { error: "refused", detail: e.message };
    throw e;
  }

  try {
    const sent = (await (await call(token, `/invoices?external_id=${p.id}`, { method: "POST", type: "application/pdf", body: pdf, timeout: 40000 })).json()) as { id: number };
    check(await db.from("einvoices").update({ status: "sent", superpdp_id: sent.id } as never).eq("id", p.id));
    return { ok: number };
  } catch (e) {
    if (e instanceof SuperPdpError && e.status < 500) {
      await release();
      return { error: /receiver address/i.test(e.message) ? "address" : "refused", detail: e.message };
    }
    console.error("superpdp: send uncertain", p.id, e instanceof Error ? e.name : "unknown");
    return { error: "uncertain" }; // réponse perdue : tranché au prochain passage (settle)
  }
}

export async function invoicePdf(tenantId: string, superpdpId: number) {
  return (await call(await accessToken(tenantId), `/invoices/${superpdpId}?format=factur-x`)).arrayBuffer();
}

/** Paiement reçu par virement : prévient le client et l'administration (statut « Encaissée »). */
export async function markPaid(tenantId: string, invoiceId: string): Promise<boolean> {
  const db = adminClient();
  const token = await accessToken(tenantId);
  // Réservé avant l'appel : un double clic ne déclare pas deux fois le même paiement
  const rows = check(await db.from("einvoices").select("status, superpdp_id").eq("id", invoiceId).eq("tenant_id", tenantId).in("status", ["sent", "received", "accepted", "disputed"])) as unknown as { status: InvoiceStatus; superpdp_id: number }[];
  const row = rows[0];
  if (!row) return false;
  const taken = check(await db.from("einvoices").update({ status: "paid" } as never).eq("id", invoiceId).eq("status", row.status).select("id")) as unknown[];
  if (!taken.length) return false;
  try {
    await call(token, "/invoice_events", { method: "POST", type: "application/json", body: JSON.stringify({ invoice_id: row.superpdp_id, status_code: "fr:212" }) });
    return true;
  } catch (e) {
    // Refus net : retour à l'état d'avant. Réponse perdue : le paiement a pu être déclaré, on ne propose pas de recommencer.
    if (e instanceof SuperPdpError && e.status < 500) check(await db.from("einvoices").update({ status: row.status } as never).eq("id", invoiceId));
    throw e;
  }
}

const PAGES = 20;
/** Relit chez Super PDP ce qui est arrivé aux factures depuis la dernière fois. */
export async function syncInvoices(tenantId: string): Promise<void> {
  const db = adminClient();
  const token = await accessToken(tenantId);
  // Une facture en cours d'envoi n'a pas encore d'identifiant : ses événements seraient manqués
  if (!(await settle(tenantId, token))) return;
  const c = check(await db.from("superpdp_connections").select("last_event_id").eq("tenant_id", tenantId).single()) as { last_event_id: number };
  let last = Number(c.last_event_id);
  for (let page = 0; page < PAGES; page++) {
    const j = (await (await call(token, `/invoice_events?limit=1000&starting_after_id=${last}`)).json()) as { data: { id: number; invoice_id: number; status_code: string }[]; has_after: boolean };
    if (!j.data.length) return;
    const ids = [...new Set(j.data.map((e) => e.invoice_id))];
    for (let i = 0; i < ids.length; i += 200) {
      const rows = check(await db.from("einvoices").select("id, superpdp_id, status").eq("tenant_id", tenantId).in("superpdp_id", ids.slice(i, i + 200))) as unknown as { id: string; superpdp_id: number; status: InvoiceStatus }[];
      for (const r of rows) {
        const status = j.data.filter((e) => e.invoice_id === Number(r.superpdp_id)).sort((a, b) => a.id - b.id).reduce((s, e) => nextStatus(s, e.status_code), r.status);
        if (status !== r.status) check(await db.from("einvoices").update({ status } as never).eq("id", r.id).eq("status", r.status));
      }
    }
    last = Math.max(...j.data.map((e) => e.id));
    check(await db.from("superpdp_connections").update({ last_event_id: last } as never).eq("tenant_id", tenantId));
    if (!j.has_after) return;
  }
}

/** Passage quotidien, pour tous les médias reliés. */
export async function syncAll() {
  const stats = { synced: 0, errors: 0 };
  if (!superpdpConfigured()) return stats;
  const rows = check(await adminClient().from("superpdp_connections").select("tenant_id").eq("broken", false)) as unknown as { tenant_id: string }[];
  for (const r of rows) {
    try {
      await syncInvoices(r.tenant_id);
      stats.synced++;
    } catch (e) {
      stats.errors++;
      console.error("superpdp: sync failed", r.tenant_id, e instanceof Error ? e.message : "unknown");
    }
  }
  return stats;
}
