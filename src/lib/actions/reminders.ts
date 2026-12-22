"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canEditOffers, getMembership } from "@/lib/dal";
import { isLocale } from "@/i18n/routing";

// Allume ou coupe les relances du compte. Rôle vérifié ici ET par la RLS.
export async function setReminders(fd: FormData) {
  const locale = fd.get("locale");
  if (!isLocale(locale)) return;
  const m = await getMembership();
  if (!m || !canEditOffers(m.role)) return;
  const on = fd.get("on") === "1";
  const supabase = await createClient();
  const { data } = await supabase.from("tenants").update({ reminders_enabled: on }).eq("id", m.tenant.id).select("id");
  if (data?.length) await supabase.rpc("log_action", { tid: m.tenant.id, act: on ? "reminders.on" : "reminders.off", tgt: null });
  revalidatePath(`/${locale}/app/subscribers`);
}
