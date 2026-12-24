import "server-only";
import { canEditSubscribers } from "@/lib/dal";
import { hasOption } from "@/lib/options";
import { createClient } from "@/lib/supabase/server";

// Portage (option « delivery », en plus de « print »). La base répartit, compte et revérifie les droits : voir la migration 30.
export type Carrier = { id: string; name: string; postcodes: string[]; rate_mills: number; active: boolean };
export type Totals = { carrier_id: string; rounds: number; copies: number; missed: number; amount_cents: number; closed: boolean };

/** Réservé à ceux qui gèrent les abonnés : les tarifs et les relevés ne regardent pas un membre en lecture seule. */
export async function canDeliver(tenantId: string, role: Parameters<typeof canEditSubscribers>[0]) {
  if (!canEditSubscribers(role)) return false;
  const [print, delivery] = await Promise.all([hasOption(tenantId, "print"), hasOption(tenantId, "delivery")]);
  return print && delivery;
}

export async function getCarriers(tenantId: string): Promise<Carrier[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("carriers").select("id, name, postcodes, rate_mills, active").eq("tenant_id", tenantId).order("name").order("id");
  if (error) throw new Error(`carriers: ${error.code}`);
  return data as Carrier[];
}

/** Un total faux ferait mal payer quelqu'un : mieux vaut une page d'erreur. */
export async function getTotals(tenantId: string, month: string): Promise<Map<string, Totals>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("delivery_totals", { p_tenant: tenantId, p_month: month });
  if (error) throw new Error(`delivery totals: ${error.code}`);
  return new Map((data as Totals[]).map((t) => [t.carrier_id, t]));
}
