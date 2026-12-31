import "server-only";
import { randomInt } from "node:crypto";
import { cookies } from "next/headers";
import { cache } from "react";
import type { PassState, PassTerms } from "@/lib/pass-rules";
import { seal, sha256, unseal } from "@/lib/paywall";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

// Pass commun entre médias (migration 75). En préparation : lecteurs d'essai seulement, rien n'est encaissé ni reversé.
// Un média ne reçoit jamais l'e-mail d'un lecteur sans son accord : le lecteur se connecte chez Klubo, jamais sur le site du média,
// puis y passe avec un billet à usage unique. Son jeton de lecture porte un numéro différent chez chaque média.

// ----- Côté média : lu au nom de la personne connectée, la base vérifie qu'elle est du média -----

export type MediaPass = PassTerms & {
  id: string; name: string; version: number; testing: boolean; state: PassState;
  site_url: string | null; accepted_at: string | null; ends_on: string | null; others: string[];
};
export type PassMonth = { pass_readers: number; readers: number; days: number; gross_cents: number; vat_cents: number; commission_cents: number; due_cents: number };

/** Pass proposés à ce média. Vide aussi si la base ne répond pas : l'onglet disparaît, le reste de l'espace marche. */
export const getMediaPasses = cache(async (tenantId: string): Promise<MediaPass[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("pass_media", { p_tenant: tenantId });
  if (error) console.error("pass_media", error.code);
  return error ? [] : (data as MediaPass[]);
});

/** Réponses attendues du média, ou null s'il n'est invité dans aucun pass : l'onglet n'existe pas. */
export async function openPasses(tenantId: string): Promise<number | null> {
  const list = await getMediaPasses(tenantId);
  return list.length ? list.filter((p) => p.state === "invited" || p.state === "changed").length : null;
}

export async function getPassShares(tenantId: string, passId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("pass_media_shares", { p_tenant: tenantId, p_pass: passId });
  if (error) throw new Error(`pass_media_shares: ${error.code}`);
  return data as (PassMonth & { month: string; closed: boolean })[];
}

export async function getPassEmails(tenantId: string, passId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("pass_media_readers", { p_tenant: tenantId, p_pass: passId });
  if (error) throw new Error(`pass_media_readers: ${error.code}`);
  return data as { email: string; shared_at: string }[];
}

// ----- Côté éditeur : chaque fonction revérifie le droit -----

export type EditorPass = PassTerms & { id: string; name: string; state: "draft" | "test"; created_at: string; accepted: number; invited: number; readers: number };
export type EditorPassMember = { tenant_id: string; name: string; state: PassState; site_url: string | null; accepted_at: string | null; ends_on: string | null };

async function editorCall<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.code}`);
  return data as T;
}
export const getPasses = () => editorCall<EditorPass[]>("admin_passes");
export const getPassMembers = (id: string) => editorCall<EditorPassMember[]>("admin_pass_members", { p_pass: id });
export const getPassReaders = (id: string) => editorCall<{ id: string; email: string; added_on: string }[]>("admin_pass_readers", { p_pass: id });
export const getPassMonth = (id: string, month: string) => editorCall<(PassMonth & { name: string; closed: boolean })[]>("admin_pass_month", { p_pass: id, p_month: month });

// ----- Côté lecteur : serveur seulement -----

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await adminClient().rpc(fn as never, args as never);
  if (error) throw new Error(`${fn}: ${error.code}`);
  return data as T;
}

/** Pass ouvert aux essais. L'identifiant tiré au hasard est le lien ; tout autre pass n'existe pas. */
export const openPass = cache(async (id: unknown): Promise<{ id: string; name: string } | null> => {
  if (!uuidSchema.safeParse(id).success) return null;
  const { data, error } = await adminClient().from("media_passes").select("id, name").eq("id", id as string).eq("state", "test").maybeSingle();
  if (error) console.error("media_passes", error.code);
  return data as { id: string; name: string } | null;
});

const codeHash = (passId: string, email: string, code: string) => sha256(`${passId}:${email}:${code}`);

/** Le code à envoyer, null si l'adresse est inconnue (à ne jamais dire), « busy » si trop de codes demandés. */
export async function newPassCode(passId: string, email: string): Promise<{ code: string | null } | "busy"> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const r = await call<"yes" | "no" | "busy" | null>("pass_code_new", { p_pass: passId, p_email: email, p_code_hash: codeHash(passId, email, code) });
  return r === "busy" ? "busy" : { code: r === "yes" ? code : null };
}
export const spendPassCode = (passId: string, email: string, code: string) =>
  call<string | null>("pass_code_spend", { p_pass: passId, p_email: email, p_code_hash: codeHash(passId, email, code) });

const PURPOSE = "klubo-pass-v1";
const SESSION_SECONDS = 30 * 86400;
const cookieName = (passId: string) => `klubo_pass_${passId.slice(0, 8)}`;

export async function openPassSession(passId: string, readerId: string) {
  (await cookies()).set(cookieName(passId), seal(PURPOSE, passId, readerId, SESSION_SECONDS), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: SESSION_SECONDS });
}
export async function closePassSession(passId: string) {
  (await cookies()).delete(cookieName(passId));
}
export async function passSession(passId: string): Promise<string | null> {
  const c = unseal(PURPOSE, (await cookies()).get(cookieName(passId))?.value);
  return c && c.t === passId ? c.s : null;
}

export type PassReader = { email: string; media: { id: string; name: string; shared: boolean }[] };
export const passReader = (passId: string, readerId: string) => call<PassReader | null>("pass_reader_view", { p_pass: passId, p_reader: readerId });
export const passTicket = (passId: string, readerId: string, tenantId: string, ticket: string) =>
  call<string | null>("pass_ticket", { p_pass: passId, p_reader: readerId, p_tenant: tenantId, p_hash: sha256(ticket) });
export const sharePassEmail = (passId: string, readerId: string, tenantId: string, on: boolean) =>
  call<null>("pass_share", { p_pass: passId, p_reader: readerId, p_tenant: tenantId, p_on: on });

/** Chaque jour : mois finis arrêtés, jours de lecture et codes périmés effacés */
export const passDaily = () => call<null>("pass_daily", {});
