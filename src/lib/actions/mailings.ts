"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, getMembership } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

export type MailingState = { error?: "fields" | "empty" | "failed" } | undefined;
const input = z.object({ title: z.string().trim().min(1).max(80), ship_on: z.iso.date() });

// Rôle vérifié ici ; la base revérifie le rôle et l'option à chaque écriture.
async function context(fd: FormData) {
  const locale = fd.get("locale");
  const m = await getMembership();
  if (!isLocale(locale) || !m || !canEditSubscribers(m.role)) return null;
  const id = uuidSchema.safeParse(fd.get("id"));
  return { locale, tid: m.tenant.id, id: id.success ? id.data : null, base: `/${locale}/app/mailings`, supabase: await createClient() };
}
const refresh = (locale: string) => revalidatePath(`/${locale}/app`, "layout"); // la page et le compteur de l'onglet

export async function createMailing(_: MailingState, fd: FormData): Promise<MailingState> {
  const c = await context(fd);
  if (!c) return { error: "failed" };
  const v = input.safeParse({ title: fd.get("title"), ship_on: fd.get("ship_on") });
  // Une année mal tapée fausserait toute la liste
  if (!v.success || Math.abs(Date.parse(v.data.ship_on) - Date.now()) > 366 * 864e5) return { error: "fields" };
  const { data, error } = await c.supabase.from("mailings").insert({ tenant_id: c.tid, ...v.data }).select("id").single();
  if (error) return { error: "failed" };
  redirect(`${c.base}/${data.id}`);
}

export async function lockMailing(_: MailingState, fd: FormData): Promise<MailingState> {
  const c = await context(fd);
  if (!c?.id) return { error: "failed" };
  const { error } = await c.supabase.rpc("mailing_lock", { p_mailing: c.id });
  if (error) return { error: error.message === "empty" ? "empty" : "failed" };
  refresh(c.locale);
}

export async function deleteMailing(fd: FormData) {
  const c = await context(fd);
  if (!c?.id) return;
  await c.supabase.from("mailings").delete().eq("id", c.id).eq("tenant_id", c.tid).eq("status", "draft");
  redirect(c.base);
}

export async function returnCopy(_: MailingState, fd: FormData): Promise<MailingState> {
  const c = await context(fd);
  if (!c?.id) return { error: "failed" };
  const { error } = await c.supabase.rpc("mailing_return", { p_line: c.id, p_returned: fd.get("returned") === "1" });
  if (error) return { error: "failed" };
  refresh(c.locale);
}

export async function closeReport(_: MailingState, fd: FormData): Promise<MailingState> {
  const c = await context(fd);
  if (!c?.id) return { error: "failed" };
  const { error } = await c.supabase.rpc("mailing_report_close", { p_line: c.id, p_resent: fd.get("resent") === "1" });
  if (error) return { error: "failed" };
  refresh(c.locale);
}
