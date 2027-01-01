import "server-only";
import { cache } from "react";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { CatalogOption, Charge, OptionKey, TenantOption } from "@/lib/options-rules";

/** L'option est-elle ouverte chez ce média (comprise, payée ou offerte) ? À vérifier côté serveur avant chaque usage. Lu une seule fois par affichage. */
export const hasOption = cache(async (tenantId: string, key: OptionKey): Promise<boolean> => {
  const { data, error } = await adminClient().rpc("has_option", { p_tenant: tenantId, p_option: key } as never);
  if (error) throw new Error(`has_option: ${error.code}`);
  return data === true;
});

export const getCatalog = cache(async (): Promise<CatalogOption[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("option_catalog");
  if (error) throw new Error(`option_catalog: ${error.code}`);
  return data as CatalogOption[];
});

export type KluboInvoice = { id: string; month: string; total_cents: number; status: "draft" | "open" | "paid" | "no_method" | "void"; livemode: boolean; hosted_url: string | null };

/** Options, montants à venir, moyen de paiement et factures d'un média, lus au nom de la personne connectée (RLS). */
export async function getTenantOptions(tenantId: string) {
  const supabase = await createClient();
  const [options, charges, billing, invoices] = await Promise.all([
    supabase.from("tenant_options").select("option_key, state, activated_on, ends_on").eq("tenant_id", tenantId),
    supabase.from("klubo_charges").select("id, option_key, kind, month, amount_cents").eq("tenant_id", tenantId).is("invoice_id", null).order("created_at"),
    supabase.from("klubo_billing").select("method_label, livemode").eq("tenant_id", tenantId).maybeSingle(),
    supabase.from("klubo_invoices").select("id, month, total_cents, status, livemode, hosted_url").eq("tenant_id", tenantId).order("month", { ascending: false }).limit(24),
  ]);
  const failed = options.error ?? charges.error ?? billing.error ?? invoices.error;
  if (failed) throw new Error(`tenant options: ${failed.code}`);
  return {
    options: options.data as TenantOption[],
    charges: charges.data as Charge[],
    method: billing.data as { method_label: string | null; livemode: boolean } | null,
    invoices: invoices.data as KluboInvoice[],
  };
}
