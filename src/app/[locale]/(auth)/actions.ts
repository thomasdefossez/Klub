"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { isLocale, defaultLocale } from "@/i18n/routing";
import { emailSchema, loginSchema, signupSchema } from "@/lib/validation";

export type AuthState = { ok?: boolean; error?: "fixFields" | "invalid" | "tooMany" | "genericError"; fields?: string[] } | undefined;

const loc = (fd: FormData) => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};
// L'URL de retour est construite depuis la configuration, jamais depuis l'en-tête Host (anti-redirection ouverte, INP-08)
const callback = (locale: string, next: string) => `${env().NEXT_PUBLIC_SITE_URL}/auth/callback?next=${encodeURIComponent(`/${locale}${next}`)}`;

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
  redirect(`/${loc(fd)}/app`);
}

export async function magicLink(_: AuthState, fd: FormData): Promise<AuthState> {
  const parsed = emailSchema.safeParse(fd.get("email"));
  if (!parsed.success) return { error: "fixFields", fields: ["email"] };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({ email: parsed.data, options: { shouldCreateUser: false, emailRedirectTo: callback(loc(fd), "/app") } });
  if (error && error.status === 429) return mapError(429);
  return { ok: true };
}

export async function google(fd: FormData) {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: callback(loc(fd), "/app") } });
  if (error || !data.url) redirect(`/${loc(fd)}/login`);
  redirect(data.url);
}

export async function signOut(fd: FormData) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect(`/${loc(fd)}`);
}
