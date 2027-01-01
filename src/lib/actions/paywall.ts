"use server";
import { revalidatePath } from "next/cache";
import { adminClient } from "@/lib/supabase/admin";
import { canEditOffers, canEditSubscribers, getMembership, requireUser } from "@/lib/dal";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { paywallSettingsSchema } from "@/lib/paywall-settings";
import { createClient } from "@/lib/supabase/server";
import type { InstallSeen } from "@/lib/install";
import { installSeen } from "@/lib/install-seen";
import { newSecretKey, normEmail, sha256 } from "@/lib/paywall";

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

/** Bouton « Vérifier » de l'assistant d'installation. Lecture seule, pour son propre média. `null` : vérification impossible. */
export async function checkInstall(): Promise<InstallSeen | null> {
  const m = await getMembership();
  if (!m) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("paywall_keys").select("secret_created_at").eq("tenant_id", m.tenant.id).maybeSingle();
  if (error) return null;
  return installSeen(m.tenant.id, (data as { secret_created_at: string | null } | null)?.secret_created_at ?? null);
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

export type ForgetState = { done?: "yes" | "unknown"; error?: "forbidden" | "genericError" } | undefined;

// Un lecteur demande à être effacé de l'infolettre : l'adresse et la preuve de son accord disparaissent.
export async function forgetSignup(_: ForgetState, fd: FormData): Promise<ForgetState> {
  const l = fd.get("locale");
  const locale = isLocale(l) ? l : defaultLocale;
  await requireUser(locale);
  const m = await getMembership();
  if (!m || !canEditSubscribers(m.role)) return { error: "forbidden" };
  const email = normEmail(fd.get("email"));
  if (!email) return { done: "unknown" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("newsletter_signups").delete().eq("tenant_id", m.tenant.id).eq("email", email).select("email");
  if (error) return { error: "genericError" };
  // Même demande, même effet : l'empreinte gardée s'il a lu un article offert par un abonné
  const { data: friend, error: failed } = await supabase.rpc("article_gift_forget", { p_tenant: m.tenant.id, p_email: email });
  if (failed) return { error: "genericError" };
  const done = !!data.length || friend === true;
  if (done) await supabase.rpc("log_action", { tid: m.tenant.id, act: "newsletter.forget", tgt: "1" });
  revalidatePath(`/${locale}/app/paywall`);
  return { done: done ? "yes" : "unknown" };
}
