import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import type { Locale } from "@/i18n/routing";
import { requireUser } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { monthlyCost, type Pricing } from "@/lib/pricing";
import type { ApiEndpoint } from "@/lib/api-usage";
import type { CatalogOption, OptionKey } from "@/lib/options-rules";
import { toPricing } from "@/lib/pricing-server";

// Espace éditeur : lecture au nom de la personne connectée. La base revérifie le droit dans chaque fonction admin_*.
export const isEditor = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.rpc("is_platform_admin");
  return data === true;
});

// Double authentification passée dans cette session ? Sert à orienter ; c'est la base qui bloque réellement.
export const hasSecondFactor = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return data?.currentLevel === "aal2";
});

// Pour toute autre personne, l'espace n'existe pas (404). Pour l'éditeur, le code à usage unique est obligatoire.
export async function requireEditorAccount(locale: Locale) {
  await requireUser(locale);
  if (!(await isEditor())) notFound();
}
export async function requireEditor(locale: Locale) {
  await requireEditorAccount(locale);
  if (!(await hasSecondFactor())) redirect(`/${locale}/admin-code`);
}

export type Client = {
  id: string; name: string; created_at: string;
  stripe_ok: boolean; offers_ok: boolean; brand_ok: boolean;
  active_count: number; suspended_at: string | null;
};
export type Invite = { id: string; name: string; email: string; created_at: string };

export async function getClients(): Promise<Client[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_clients");
  if (error) throw new Error(`admin_clients: ${error.code}`);
  return data as Client[];
}

export type ClientDetail = {
  domain: "on" | "pending" | null; paywall: boolean; reminders: boolean; logo: boolean;
  offers: string[];
  team: { id: string; name: string | null; email: string; role: "owner" | "admin" | "manager" | "viewer" }[];
  api: Partial<Record<ApiEndpoint, number>>; api_last: string | null;
};
export async function getClientDetail(id: string): Promise<ClientDetail> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_client_detail", { p_tenant: id });
  if (error) throw new Error(`admin_client_detail: ${error.code}`);
  return data as ClientDetail;
}

export type ClientAssistant = { open: boolean; enabled: boolean; quota: number; used: number };
export async function getClientAssistant(id: string): Promise<ClientAssistant> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_assistant", { p_tenant: id });
  if (error) throw new Error(`admin_assistant: ${error.code}`);
  return data as ClientAssistant;
}

export type EditorOption = CatalogOption & { sold: number; ending: number };
export const getEditorOptions = cache(async (): Promise<EditorOption[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_options");
  if (error) throw new Error(`admin_options: ${error.code}`);
  return data as EditorOption[];
});

export type ClientOptionsData = {
  legal_name: string | null;
  siren: string | null;
  vat_number: string | null;
  method: string | null;
  options: Partial<Record<OptionKey, "on" | "gift" | "stop">>;
  charges: { key: OptionKey; kind: "prorata" | "once"; cents: number }[];
  invoices: { id: string; month: string; cents: number; status: "draft" | "open" | "paid" | "no_method" | "void"; test: boolean }[];
};
export async function getClientOptions(id: string): Promise<ClientOptionsData> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_client_options", { p_tenant: id });
  if (error) throw new Error(`admin_client_options: ${error.code}`);
  return data as ClientOptionsData;
}

export async function getInvites(): Promise<Invite[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_invites");
  if (error) throw new Error(`admin_invites: ${error.code}`);
  return data as Invite[];
}

export async function getNextPricing(): Promise<{ from: string; pricing: Pricing } | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_next_pricing").maybeSingle();
  if (error) throw new Error(`admin_next_pricing: ${error.code}`);
  const row = data as (Parameters<typeof toPricing>[0] & { effective_from: string }) | null;
  return row ? { from: row.effective_from, pricing: toPricing(row) } : null;
}

// « En ligne » = la page publique accepte des abonnés (mêmes conditions que /s/[slug]).
export const isOnline = (c: Client) => c.stripe_ok && c.offers_ok && !c.suspended_at;

export function clientStatus(c: Client): { label: string; tag: string } {
  if (c.suspended_at) return { label: "Suspendu", tag: "cancelled" };
  if (!c.stripe_ok) return { label: "Stripe à connecter", tag: "pending" };
  if (!c.offers_ok) return { label: "Offres à choisir", tag: "pending" };
  return { label: "En ligne", tag: "active" };
}

export const clientDue = (c: Client, p: Pricing) => (c.suspended_at ? 0 : monthlyCost(c.active_count, p));

export const num = (v: number) => v.toLocaleString("fr-FR");
export const eur = (v: number, max = 2) => v.toLocaleString("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: max });
