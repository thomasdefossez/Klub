"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { isLocale, defaultLocale } from "@/i18n/routing";
import { isRecentRecovery } from "@/lib/recovery";
import { emailSchema, loginSchema, newPasswordSchema, signupSchema } from "@/lib/validation";

export type AuthState = { ok?: boolean; error?: "fixFields" | "invalid" | "tooMany" | "genericError" | "mismatch" | "samePassword" | "weakPassword" | "expired"; fields?: string[] } | undefined;

const loc = (fd: FormData) => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};
// L'URL de retour est construite depuis la configuration, jamais depuis l'en-tête Host (anti-redirection ouverte, INP-08)
const callback = (locale: string, next: string) => `${env().NEXT_PUBLIC_SITE_URL}/auth/callback?next=${encodeURIComponent(`/${locale}${next}`)}`;

// Après la connexion : le tableau de bord, ou la demande d’accès d’un assistant. Aucune autre valeur du formulaire n’est suivie.
const landing = (fd: FormData) => (fd.get("next") === "/connect" ? "/connect" : "/app");

function mapError(status?: number): AuthState {
  return { error: status === 429 ? "tooMany" : "genericError" };
}

export async function signup(_: AuthState, fd: FormData): Promise<AuthState> {
  const parsed = signupSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { error: "fixFields", fields: parsed.error.issues.map((i) => String(i.path[0])) };
  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: { data: { first_name: parsed.data.firstName }, emailRedirectTo: callback(loc(fd), "/onboarding") },
  });
  // Même réponse que le compte existe ou non (AUTH-10)
  if (error && error.status === 429) return mapError(429);
  return { ok: true };
}

export async function login(_: AuthState, fd: FormData): Promise<AuthState> {
  const parsed = loginSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return error.status === 429 ? mapError(429) : { error: "invalid" };
  redirect(`/${loc(fd)}${landing(fd)}`);
}

export async function magicLink(_: AuthState, fd: FormData): Promise<AuthState> {
  const parsed = emailSchema.safeParse(fd.get("email"));
  if (!parsed.success) return { error: "fixFields", fields: ["email"] };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({ email: parsed.data, options: { shouldCreateUser: false, emailRedirectTo: callback(loc(fd), landing(fd)) } });
  if (error && error.status === 429) return mapError(429);
  return { ok: true };
}

// Mot de passe oublié : même réponse que le compte existe ou non (AUTH-10)
export async function forgotPassword(_: AuthState, fd: FormData): Promise<AuthState> {
  const parsed = emailSchema.safeParse(fd.get("email"));
  if (!parsed.success) return { error: "fixFields", fields: ["email"] };
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data, { redirectTo: callback(loc(fd), "/reset") });
  if (error && error.status === 429) return mapError(429);
  return { ok: true };
}

// Nouveau mot de passe, après le lien reçu par e-mail (la session vient du callback)
export async function resetPassword(_: AuthState, fd: FormData): Promise<AuthState> {
  const parsed = newPasswordSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) {
    const mismatch = parsed.error.issues.some((i) => i.path[0] === "confirm" && i.code === "custom");
    return mismatch ? { error: "mismatch", fields: ["confirm"] } : { error: "fixFields", fields: parsed.error.issues.map((i) => String(i.path[0])) };
  }
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub || !isRecentRecovery(claims.claims)) return { error: "expired" };
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.status === 429) return mapError(429);
    if (error.code === "same_password") return { error: "samePassword", fields: ["password"] };
    if (error.code === "weak_password") return { error: "weakPassword", fields: ["password"] };
    if (error.code === "reauthentication_needed" || error.status === 401) return { error: "expired" };
    return mapError(error.status);
  }
  // Les autres appareils connectés sont déconnectés (si quelqu'un avait volé une session)
  await supabase.auth.signOut({ scope: "others" });
  // Ses assistants reliés aussi : un voleur aurait pu en relier un
  await supabase.from("mcp_connections").delete().eq("user_id", claims.claims.sub);
  redirect(`/${loc(fd)}/app`);
}

export async function google(fd: FormData) {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: callback(loc(fd), landing(fd)) } });
  if (error || !data.url) redirect(`/${loc(fd)}/login`);
  redirect(data.url);
}

export async function signOut(fd: FormData) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect(`/${loc(fd)}`);
}
