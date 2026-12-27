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

export type MapStop = {
  subscriber_id: string; carrier_id: string; manual: boolean; placed: boolean; stop: number; recipient: string; line1: string; postcode: string; city: string; country: string;
  lon: number | null; lat: number | null; geo: "exact" | "near" | "none" | null;
};
export type Depot = { address: string; lon: number; lat: number };

/** Toutes les tournées, dans l'ordre de passage. La base rend 1 000 lignes au plus à la fois. */
export async function getMapStops(tenantId: string): Promise<MapStop[]> {
  const supabase = await createClient();
  const all: MapStop[] = [];
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await supabase.rpc("delivery_map", { p_tenant: tenantId }).range(from, from + 999);
    if (error) throw new Error(`delivery map: ${error.code}`);
    all.push(...(data as MapStop[]));
    if (data.length < 1000) break;
  }
  return all;
}

export async function getDepot(tenantId: string): Promise<Depot | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("delivery_depots").select("address, lon, lat").eq("tenant_id", tenantId).maybeSingle();
  if (error) throw new Error(`depot: ${error.code}`);
  return data as Depot | null;
}
