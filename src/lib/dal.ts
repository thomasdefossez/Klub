import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Locale } from "@/i18n/routing";

export type Role = "owner" | "admin" | "manager" | "viewer";
export type Tenant = { id: string; name: string; slug: string; kind: string; onboarding_step: number };

// Couche d'accès aux données : toute page privée passe par ici (vérification serveur à chaque requête).
export const getUser = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user ?? null;
});

export async function requireUser(locale: Locale) {
  const user = await getUser();
  if (!user) redirect(`/${locale}/login`);
  return user;
}

export const getMembership = cache(async (): Promise<{ tenant: Tenant; role: Role } | null> => {
  const user = await getUser();
  if (!user) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("memberships")
    .select("role, tenants(id, name, slug, kind, onboarding_step)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!data || !data.tenants) return null;
  const tenant = (Array.isArray(data.tenants) ? data.tenants[0] : data.tenants) as Tenant;
  return { tenant, role: data.role as Role };
});

export async function requireTenant(locale: Locale) {
  await requireUser(locale);
  const m = await getMembership();
  if (!m) redirect(`/${locale}/onboarding`);
  return m;
}

export const canManageTeam = (r: Role) => r === "owner" || r === "admin";
export const canEditOffers = (r: Role) => r === "owner" || r === "admin";
export const canEditSubscribers = (r: Role) => r !== "viewer";
// Reprise de tout un fichier d'abonnés : elle change la facture Klubo du média
export const canImport = (r: Role) => r === "owner" || r === "admin";
// Effacement définitif : réservé au propriétaire et aux admins
export const canAnonymize = (r: Role) => r === "owner" || r === "admin";
