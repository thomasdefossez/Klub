"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, getMembership } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { emailSchema, uuidSchema } from "@/lib/validation";
import { parseCompanyIds, type CompanyIds, type CompanyIdsError } from "@/lib/company-ids";

export type PayerValues = { name: string; email: string; contact: string; address: string } & CompanyIds;
export type PayerState = { error?: "fields" | "failed" | CompanyIdsError; /** saisie à remettre dans le formulaire */ typed?: PayerValues } | undefined;

const input = z.object({
  name: z.string().trim().min(1).max(80),
  email: emailSchema,
  contact: z.string().trim().max(80),
  address: z.string().trim().max(400),
});

// Rôle vérifié ici et dans la base (payer_save, payer_choose).
async function context(fd: FormData) {
  const locale = fd.get("locale");
  const m = await getMembership();
  const id = uuidSchema.safeParse(fd.get("id"));
  if (!isLocale(locale) || !m || !canEditSubscribers(m.role) || !id.success) return null;
  const payer = uuidSchema.safeParse(fd.get("payer"));
  return { tid: m.tenant.id, id: id.data, payer: payer.success ? payer.data : null, path: `/${locale}/app/subscribers`, supabase: await createClient() };
}

/** Enregistre un nouveau payeur pour cet abonné, ou modifie le sien (champ payer). */
export async function savePayer(_: PayerState, fd: FormData): Promise<PayerState> {
  const c = await context(fd);
  const text = (k: keyof PayerValues) => String(fd.get(k) ?? "").slice(0, 1000);
  const typed = { name: text("name"), email: text("email"), contact: text("contact"), address: text("address"), siren: text("siren"), vat_number: text("vat_number") };
  const v = input.safeParse(typed);
  if (!c) return { error: "failed", typed };
  if (!v.success) return { error: "fields", typed };
  const ids = parseCompanyIds(typed.siren, typed.vat_number, "siret");
  if ("error" in ids) return { error: ids.error, typed };
  const { error } = await c.supabase.rpc("payer_save", { p_tenant: c.tid, p_subscriber: c.id, p_payer: c.payer, p_name: v.data.name, p_email: v.data.email, p_contact: v.data.contact, p_address: v.data.address, p_siren: ids.ok.siren, p_vat_number: ids.ok.vat_number });
  if (error) return { error: "failed", typed };
  revalidatePath(c.path, "layout");
}

/** Un payeur déjà enregistré, ou l'abonné lui-même (champ payer vide). */
export async function choosePayer(_: PayerState, fd: FormData): Promise<PayerState> {
  const c = await context(fd);
  if (!c) return { error: "failed" };
  const { error } = await c.supabase.rpc("payer_choose", { p_tenant: c.tid, p_subscriber: c.id, p_payer: c.payer });
  if (error) return { error: "failed" };
  revalidatePath(c.path, "layout");
}
