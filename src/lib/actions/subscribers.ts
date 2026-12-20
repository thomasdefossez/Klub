"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canEditSubscribers, getMembership } from "@/lib/dal";
import { isLocale } from "@/i18n/routing";
import { statusSchema, uuidSchema } from "@/lib/validation";
import { z } from "zod";

// Actions sensibles : rôle vérifié ici ET par la RLS ; chaque action est journalisée (LOG-01).
export async function setStatus(fd: FormData) {
  const id = uuidSchema.safeParse(fd.get("id"));
  const status = statusSchema.safeParse(fd.get("status"));
  const locale = fd.get("locale");
  if (!id.success || !status.success || !isLocale(locale)) return;
  const m = await getMembership();
  if (!m || !canEditSubscribers(m.role)) return;
  const supabase = await createClient();
  const { data } = await supabase.from("subscribers").update({ status: status.data }).eq("id", id.data).eq("tenant_id", m.tenant.id).select("id");
  if (data?.length) await supabase.rpc("log_action", { tid: m.tenant.id, act: `subscriber.${status.data}`, tgt: id.data });
  revalidatePath(`/${locale}/app/subscribers/${id.data}`);
}

export async function saveNote(fd: FormData) {
  const id = uuidSchema.safeParse(fd.get("id"));
  const note = z.string().max(1000).safeParse(fd.get("note") ?? "");
  const locale = fd.get("locale");
  if (!id.success || !note.success || !isLocale(locale)) return;
  const m = await getMembership();
  if (!m || !canEditSubscribers(m.role)) return;
  const supabase = await createClient();
  await supabase.from("subscribers").update({ note: note.data }).eq("id", id.data).eq("tenant_id", m.tenant.id);
  revalidatePath(`/${locale}/app/subscribers/${id.data}`);
}
