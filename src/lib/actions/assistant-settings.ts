"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { canEditOffers, getMembership } from "@/lib/dal";
import { requireEditor } from "@/lib/editor";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { emailSchema, uuidSchema } from "@/lib/validation";

const loc = (fd: FormData) => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};

export type AssistantSettingsState = { ok?: boolean; error?: "forbidden" | "email" | "genericError" } | undefined;
const schema = z.object({
  enabled: z.literal("on").nullish().transform((v) => v === "on"),
  support_email: z.union([z.literal("").transform(() => null), emailSchema]),
  knowledge: z.string().trim().max(3000).transform((v) => v || null),
});

// Réglages de l'assistant par le média. Rôle vérifié ici ET par la RLS.
export async function saveAssistant(_: AssistantSettingsState, fd: FormData): Promise<AssistantSettingsState> {
  const m = await getMembership();
  if (!m || !canEditOffers(m.role)) return { error: "forbidden" };
  // Un navigateur compte un retour à la ligne pour 1 caractère mais en envoie 2
  const knowledge = String(fd.get("knowledge") ?? "").replace(/\r\n/g, "\n");
  const p = schema.safeParse({ enabled: fd.get("enabled"), support_email: String(fd.get("support_email") ?? "").trim(), knowledge });
  if (!p.success) return { error: p.error.issues.some((i) => i.path[0] === "support_email") ? "email" : "genericError" };
  if (p.data.enabled && !p.data.support_email) return { error: "email" };
  const supabase = await createClient();
  const { error } = await supabase.from("assistant_settings").upsert({ tenant_id: m.tenant.id, ...p.data, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" });
  if (error) {
    console.error("assistant settings", error.code);
    return { error: "genericError" };
  }
  await supabase.rpc("log_action", { tid: m.tenant.id, act: p.data.enabled ? "assistant.on" : "assistant.off", tgt: null });
  revalidatePath(`/${loc(fd)}/app/account`);
  return { ok: true };
}

/** Espace éditeur : conversations comprises par mois pour un client. */
export async function setAssistantQuota(fd: FormData) {
  const locale = loc(fd);
  await requireEditor(locale);
  const id = uuidSchema.safeParse(fd.get("id"));
  const quota = z.string().trim().regex(/^\d{1,6}$/).transform(Number).pipe(z.number().max(100_000)).safeParse(fd.get("quota"));
  if (!id.success || !quota.success) throw new Error("invalid assistant quota");
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_assistant", { p_tenant: id.data, p_quota: quota.data });
  if (error) throw new Error(`admin_set_assistant: ${error.code}`);
  revalidatePath(`/${locale}/admin/clients/${id.data}`);
}
