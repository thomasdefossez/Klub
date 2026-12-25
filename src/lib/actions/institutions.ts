"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, getMembership } from "@/lib/dal";
import { parseDomains } from "@/lib/institutions-rules";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

export type InstitutionField = "name" | "domains" | "seats" | "ends_on";
export type InstitutionFormState = { error?: "name" | "domains" | "public" | "taken" | "seats" | "date" | "failed"; /** saisie à remettre dans le formulaire */ typed?: Record<InstitutionField, string>; saved?: true } | undefined;

// Rôle vérifié ici ; la base revérifie le rôle et l'option à chaque écriture.
async function context(fd: FormData) {
  const locale = fd.get("locale");
  const m = await getMembership();
  if (!isLocale(locale) || !m || !canEditSubscribers(m.role)) return null;
  const id = uuidSchema.safeParse(fd.get("id"));
  return { tid: m.tenant.id, id: id.success ? id.data : null, base: `/${locale}/app/institutions`, supabase: await createClient() };
}

const text = (fd: FormData, k: InstitutionField) => String(fd.get(k) ?? "").slice(0, 2000);
const seatsSchema = z.union([z.literal("").transform(() => null), z.coerce.number().int().min(1).max(1_000_000)]);
/** Refus de la base (institution_save) et message à montrer */
const REFUSED = { "public domain": "public", "domain taken": "taken", date: "date", domains: "domains" } as const;

export async function saveInstitution(_: InstitutionFormState, fd: FormData): Promise<InstitutionFormState> {
  const c = await context(fd);
  const typed = { name: text(fd, "name"), domains: text(fd, "domains"), seats: text(fd, "seats"), ends_on: text(fd, "ends_on") };
  if (!c) return { error: "failed", typed };
  const name = z.string().trim().min(1).max(80).safeParse(typed.name);
  if (!name.success) return { error: "name", typed };
  const domains = parseDomains(typed.domains);
  if (!domains) return { error: "domains", typed };
  const seats = seatsSchema.safeParse(typed.seats.replace(/\s/g, ""));
  if (!seats.success) return { error: "seats", typed };
  const end = z.iso.date().safeParse(typed.ends_on);
  if (!end.success) return { error: "date", typed };
  const { data, error } = await c.supabase.rpc("institution_save", { p_tenant: c.tid, p_id: c.id, p_name: name.data, p_domains: domains, p_seats: seats.data, p_ends_on: end.data });
  if (error) return { error: REFUSED[error.message as keyof typeof REFUSED] ?? "failed", typed };
  if (!c.id) redirect(`${c.base}/${data}`);
  revalidatePath(c.base, "layout");
  return { saved: true };
}

export async function setInstitution(_: { error: true } | undefined, fd: FormData): Promise<{ error: true } | undefined> {
  const c = await context(fd);
  const action = z.enum(["cut", "restore", "extend", "delete"]).safeParse(fd.get("action"));
  if (!c?.id || !action.success) return { error: true };
  const { error } = await c.supabase.rpc("institution_set", { p_tenant: c.tid, p_id: c.id, p_action: action.data });
  if (error) return { error: true };
  revalidatePath(c.base, "layout");
  if (action.data === "delete") redirect(c.base);
}
