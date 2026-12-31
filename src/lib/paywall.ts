import "server-only";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { adminClient } from "@/lib/supabase/admin";
import type { Visitor } from "@/lib/meter";
import { serverEnv } from "@/lib/server-env";
import { institutionAccess, institutionCode, joinInstitution } from "@/lib/institutions";

// Paywall : clés du média, codes de connexion des abonnés et jetons de lecture.
// Le vrai verrou est côté serveur du média : son CMS appelle /api/paywall/access avec sa clé secrète
// et n'envoie l'article complet que si la réponse est { access: true }.

export const SITE_KEY = /^pk_[a-z0-9]{24}$/;
export const SECRET_KEY = /^sk_[a-z0-9]{40}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
export const TOKEN_DAYS = 30;
const CODE_MINUTES = 10;
export const MAX_CODES_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

const alnum = (n: number) => {
  const abc = "abcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length: n }, () => abc[randomInt(abc.length)]).join("");
};
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const newSiteKey = () => `pk_${alnum(24)}`;
export const newSecretKey = () => `sk_${alnum(40)}`;
export const normEmail = (raw: unknown) => {
  const e = String(raw ?? "").trim().toLowerCase();
  return EMAIL.test(e) && e.length <= 120 ? e : null;
};

// Jeton de lecture signé (HMAC-SHA256) avec une clé dérivée de la clé serveur Supabase : pas de variable en plus.
// Une clé par usage : un jeton de lecture (lisible par le site du média) n'ouvre jamais l'espace abonné, et inversement.
type Purpose = "klubo-paywall-token-v1" | "klubo-reader-account-v1" | "klubo-visitor-v1" | "klubo-pass-v1";
function tokenKey(purpose: Purpose) {
  return createHmac("sha256", serverEnv("SUPABASE_SECRET_KEY")).update(purpose).digest();
}
const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
type Claims = { t: string; s: string; x: number };

export function seal(purpose: Purpose, tenantId: string, subscriberId: string, seconds: number) {
  const body = b64(JSON.stringify({ t: tenantId, s: subscriberId, x: Math.floor(Date.now() / 1000) + seconds } satisfies Claims));
  return `${body}.${b64(createHmac("sha256", tokenKey(purpose)).update(body).digest())}`;
}

export function unseal(purpose: Purpose, token: unknown): Claims | null {
  if (typeof token !== "string" || token.length > 400) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const want = createHmac("sha256", tokenKey(purpose)).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const c = JSON.parse(Buffer.from(body, "base64url").toString()) as Claims;
    return typeof c.t === "string" && typeof c.s === "string" && c.x > Date.now() / 1000 ? c : null;
  } catch {
    return null;
  }
}

export const signToken = (tenantId: string, subscriberId: string) => seal("klubo-paywall-token-v1", tenantId, subscriberId, TOKEN_DAYS * 86400);
/** Lecteur d'une institution : même jeton, mais « i: » devant sa place. Il n'est jamais pris pour un abonné. */
const INSTITUTION = "i:";
/** Lecteur d'un pass commun : « p: » devant le numéro qu'il a chez ce média seulement. */
const PASS = "p:";
export const readToken = (token: unknown) => unseal("klubo-paywall-token-v1", token);

// Compteur d'un visiteur anonyme : signé pour qu'il ne puisse pas se rajouter des articles, sans rien qui l'identifie.
export function signVisitor(v: Visitor) {
  const body = b64(JSON.stringify(v));
  return `${body}.${b64(createHmac("sha256", tokenKey("klubo-visitor-v1")).update(body).digest())}`;
}
export function openVisitor(raw: unknown): Visitor | null {
  if (typeof raw !== "string" || raw.length > 1200) return null;
  const [body, sig] = raw.split(".");
  if (!body || !sig) return null;
  const want = createHmac("sha256", tokenKey("klubo-visitor-v1")).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  return JSON.parse(Buffer.from(body, "base64url").toString()) as Visitor;
}

export type Site = { tenantId: string; name: string; slug: string };

export async function siteByKey(key: unknown): Promise<Site | null> {
  if (typeof key !== "string" || !SITE_KEY.test(key)) return null;
  const { data } = await adminClient().from("paywall_keys").select("tenant_id, tenants(name, slug)").eq("site_key", key).maybeSingle();
  const row = data as { tenant_id: string; tenants: { name: string; slug: string } | { name: string; slug: string }[] | null } | null;
  if (!row?.tenants) return null;
  const t = Array.isArray(row.tenants) ? row.tenants[0] : row.tenants;
  return { tenantId: row.tenant_id, name: t.name, slug: t.slug };
}

export async function siteBySecret(header: string | null): Promise<string | null> {
  const key = header?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (!SECRET_KEY.test(key)) return null;
  const { data } = await adminClient().from("paywall_keys").select("tenant_id").eq("secret_hash", sha256(key)).maybeSingle();
  return (data as { tenant_id: string } | null)?.tenant_id ?? null;
}

// Droit d'accès relu en base à chaque appel : une résiliation coupe l'accès tout de suite, même avec un jeton valide.
// `read` compte un article lu pour l'institution du lecteur (les abonnés, eux, ont leur activité).
export async function accessFor(tenantId: string, token: unknown, read = false) {
  const c = readToken(token);
  if (!c || c.t !== tenantId) return { access: false as const, reason: "no_token" as const };
  const expires = new Date(c.x * 1000).toISOString();
  if (c.s.startsWith(INSTITUTION)) {
    const i = await institutionAccess(tenantId, c.s.slice(INSTITUTION.length), read);
    if (!i) return { access: false as const, reason: "unknown" as const };
    return { institution: i.name, access: i.open, status: i.open ? "active" : "cancelled", plan: "institution", expires };
  }
  if (c.s.startsWith(PASS)) {
    const { data: open, error } = await adminClient().rpc("pass_check" as never, { p_tenant: tenantId, p_access: c.s.slice(PASS.length), p_read: read } as never);
    if (error) console.error("pass_check", error.code);
    if (typeof open !== "boolean") return { access: false as const, reason: "unknown" as const };
    return { access: open as boolean, status: open ? "active" : "cancelled", plan: "pass", expires };
  }
  const { data } = await adminClient()
    .from("subscribers")
    .select("status, anonymized_at, offers(kind)")
    .eq("id", c.s)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  const row = data as { status: string; anonymized_at: string | null; offers: { kind: string } | { kind: string }[] | null } | null;
  if (!row || row.anonymized_at) return { access: false as const, reason: "unknown" as const };
  const offer = Array.isArray(row.offers) ? row.offers[0] : row.offers;
  return { subscriberId: c.s, access: row.status === "active", status: row.status, plan: offer?.kind ?? null, expires };
}

// Envoi d'un code : toujours la même réponse, que l'email soit abonné ou non (on ne révèle pas qui est abonné).
// `institutions` : le paywall accepte aussi les e-mails des licences ; l'espace abonné, jamais.
export async function createCode(site: Site, email: string, institutions: boolean): Promise<{ ok: true; code: string | null } | { ok: false; reason: "too_many" }> {
  const db = adminClient();
  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("reader_codes").select("id", { count: "exact", head: true }).eq("tenant_id", site.tenantId).eq("email", email).gte("created_at", since);
  if ((count ?? 0) >= MAX_CODES_PER_HOUR) return { ok: false, reason: "too_many" };
  // Les deux recherches partent toujours ensemble : la durée de la réponse ne dit pas laquelle a abouti.
  const [{ data: sub }, licence] = await Promise.all([
    db.from("subscribers").select("id").eq("tenant_id", site.tenantId).eq("kind", "individual").eq("email", email).maybeSingle(),
    institutions ? institutionCode(site.tenantId, email) : null,
  ]);
  if (licence === "busy") return { ok: false, reason: "too_many" };
  const known = !!sub || licence === "yes";
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db.from("reader_codes").insert({
    tenant_id: site.tenantId,
    email,
    // Pour un email inconnu, on enregistre quand même une ligne (limite de débit) avec un code impossible à deviner.
    code_hash: sha256(`${site.tenantId}:${email}:${known ? code : randomBytes(16).toString("hex")}`),
    expires_at: new Date(Date.now() + CODE_MINUTES * 60_000).toISOString(),
  } as never);
  return { ok: true, code: known ? code : null };
}

// Vérifie un code et le consomme.
async function spendCode(site: Site, email: string, code: unknown): Promise<boolean> {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return false;
  const db = adminClient();
  const { data } = await db
    .from("reader_codes")
    .select("id, code_hash, attempts, used_at, expires_at")
    .eq("tenant_id", site.tenantId)
    .eq("email", email)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const row = data as { id: string; code_hash: string; attempts: number; used_at: string | null; expires_at: string } | null;
  if (!row || row.used_at || row.attempts >= MAX_ATTEMPTS || new Date(row.expires_at) < new Date()) return false;
  // L'essai est compté AVANT la comparaison, de façon atomique (la ligne n'est prise que si le compteur n'a pas bougé) :
  // des centaines de requêtes envoyées en même temps ne donnent toujours que 5 essais par code.
  const { data: claimed } = await db
    .from("reader_codes")
    .update({ attempts: row.attempts + 1 } as never)
    .eq("id", row.id)
    .eq("attempts", row.attempts)
    .is("used_at", null)
    .select("id");
  if (!claimed?.length) return false;
  const ok = timingSafeEqual(Buffer.from(row.code_hash), Buffer.from(sha256(`${site.tenantId}:${email}:${code}`)));
  if (!ok) return false;
  // Usage unique, lui aussi atomique : un même code ne délivre qu'un seul jeton.
  const { data: used } = await db.from("reader_codes").update({ used_at: new Date().toISOString() } as never).eq("id", row.id).is("used_at", null).select("id");
  return !!used?.length;
}

async function subscriberByEmail(site: Site, email: string) {
  const { data } = await adminClient().from("subscribers").select("id, status").eq("tenant_id", site.tenantId).eq("kind", "individual").eq("email", email).maybeSingle();
  return data as { id: string; status: string } | null;
}

/** Connexion à l'espace abonné : l'abonné concerné, ou null. */
export async function checkCode(site: Site, email: string, code: unknown): Promise<string | null> {
  return (await spendCode(site, email, code)) ? ((await subscriberByEmail(site, email))?.id ?? null) : null;
}

/** Connexion au paywall : un jeton de lecture. L'abonnement actif passe avant la licence de l'établissement. « full » : plus de place. */
export async function verifyCode(site: Site, email: string, code: unknown): Promise<{ token: string } | "full" | null> {
  if (!(await spendCode(site, email, code))) return null;
  const sub = await subscriberByEmail(site, email);
  const place = sub?.status === "active" ? null : await joinInstitution(site.tenantId, email);
  if (place && place !== "full") return { token: signToken(site.tenantId, INSTITUTION + place.id) };
  return sub ? { token: signToken(site.tenantId, sub.id) } : place;
}

/** Billet du pass commun contre un jeton de lecture, une seule fois et chez ce média seulement. */
export async function passToken(tenantId: string, ticket: unknown): Promise<string | null> {
  if (typeof ticket !== "string" || !/^[\w-]{43}$/.test(ticket)) return null;
  const { data, error } = await adminClient().rpc("pass_ticket_use" as never, { p_tenant: tenantId, p_hash: sha256(ticket) } as never);
  if (error) console.error("pass_ticket_use", error.code);
  return typeof data === "string" ? signToken(tenantId, PASS + data) : null;
}

// Appels depuis le site du média (autre domaine) : CORS ouvert, sans cookie. La clé publique n'ouvre aucun droit.
export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "no-store",
};
export const json = (body: unknown, status = 200, headers: Record<string, string> = CORS) =>
  Response.json(body, { status, headers });
