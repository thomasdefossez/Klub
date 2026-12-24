"use server";
import { revalidatePath } from "next/cache";
import { adminClient } from "@/lib/supabase/admin";
import { canEditOffers, getMembership, requireUser } from "@/lib/dal";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { paywallSettingsSchema } from "@/lib/paywall-settings";
import { createClient } from "@/lib/supabase/server";
import { newSecretKey, sha256 } from "@/lib/paywall";

export type SecretState = { secret?: string; error?: "forbidden" | "genericError" } | undefined;

// Crée (ou remplace) la clé secrète du média. Elle n'est renvoyée qu'une fois ; seule son empreinte est stockée.
export async function generateSecret(_: SecretState, fd: FormData): Promise<SecretState> {
  const l = fd.get("locale");
  const locale = isLocale(l) ? l : defaultLocale;
  await requireUser(locale);
  const m = await getMembership();
  if (!m || !canEditOffers(m.role)) return { error: "forbidden" };
  const secret = newSecretKey();
  const db = adminClient();
  const { error } = await db
    .from("paywall_keys")
    .update({ secret_hash: sha256(secret), secret_hint: secret.slice(-4), secret_created_at: new Date().toISOString() } as never)
    .eq("tenant_id", m.tenant.id);
  if (error) return { error: "genericError" };
  await db.from("audit_log").insert({ tenant_id: m.tenant.id, actor: (await requireUser(locale)).id, action: "paywall.secret" } as never);
  revalidatePath(`/${locale}/app/paywall`);
  return { secret };
}

export type SettingsState = { ok?: true; error?: "forbidden" | "fixFields" | "genericError" } | undefined;

export async function savePaywallSettings(_: SettingsState, fd: FormData): Promise<SettingsState> {
  const l = fd.get("locale");
  const locale = isLocale(l) ? l : defaultLocale;
  await requireUser(locale);
  const m = await getMembership();
  if (!m || !canEditOffers(m.role)) return { error: "forbidden" };
  const parsed = paywallSettingsSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { error: "fixFields" };
  const supabase = await createClient();
  const { error } = await supabase.from("paywall_settings").upsert({ tenant_id: m.tenant.id, ...parsed.data, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" });
  if (error) {
    console.error("paywall settings save", error.code);
    return { error: "genericError" };
  }
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "paywall.settings", tgt: parsed.data.layout });
  revalidatePath(`/${locale}/app/paywall`);
  return { ok: true };
}
