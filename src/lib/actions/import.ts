"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isLocale } from "@/i18n/routing";
import { canImport, getMembership } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

// Reprise des abonnés d'un autre outil. Le rôle est vérifié ici et dans la base, qui relit chaque ligne (import_rows).
// Aucun e-mail ne part d'ici : c'est au média d'écrire à ses abonnés.

const text = (max: number) => z.string().max(max).optional();
const rowSchema = z.object({
  email: z.string().max(120), first: z.string().max(60), last: z.string().max(60), offer: z.uuid().nullable(), status: z.enum(["active", "paused", "ended"]),
  start: z.iso.date().nullable(), end: z.iso.date().nullable(), line1: text(100), line2: text(100), postcode: text(12), city: text(60), country: text(2),
});

async function context() {
  const m = await getMembership();
  return m && canImport(m.role) ? { tid: m.tenant.id, supabase: await createClient() } : null;
}

export type Check = { fresh: number; known: number; kept: number };
export async function checkImport(emails: string[]): Promise<Check | null> {
  const c = await context();
  const list = z.array(z.string().max(120)).max(5000).safeParse(emails);
  if (!c || !list.success) return null;
  const { data, error } = await c.supabase.rpc("import_check", { p_tenant: c.tid, p_emails: list.data }).maybeSingle();
  if (error) console.error("import check", error.code);
  return error ? null : (data as Check);
}

export async function startImport(): Promise<string | null> {
  const c = await context();
  if (!c) return null;
  const { data, error } = await c.supabase.rpc("import_start", { p_tenant: c.tid });
  if (error) console.error("import start", error.code);
  return error ? null : (data as string);
}

export type Sent = { created: number; updated: number; kept: number; refused: number };
/** Un paquet de lignes. Rejouable : renvoyer le même ne crée personne de plus. */
export async function sendRows(id: string, rows: unknown): Promise<Sent | null> {
  const c = await context();
  const list = z.array(rowSchema).max(500).safeParse(rows);
  if (!c || !uuidSchema.safeParse(id).success || !list.success) return null;
  const { data, error } = await c.supabase.rpc("import_rows", { p_tenant: c.tid, p_import: id, p_rows: list.data });
  if (error) console.error("import rows", error.code);
  return error ? null : (data as Sent);
}

export type UndoState = { error?: true; removed?: number } | undefined;
export async function undoImport(_: UndoState, fd: FormData): Promise<UndoState> {
  const c = await context();
  const id = uuidSchema.safeParse(fd.get("id"));
  const locale = fd.get("locale");
  if (!c || !id.success || !isLocale(locale)) return { error: true };
  const { data, error } = await c.supabase.rpc("import_undo", { p_tenant: c.tid, p_import: id.data });
  if (error) return { error: true };
  revalidatePath(`/${locale}/app`, "layout");
  return { removed: data as number };
}
