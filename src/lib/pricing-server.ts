import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import type { Pricing } from "@/lib/pricing";

type Row = { free_subscribers: number; rate_10k: number; rate_50k: number; rate_above: number };
export const toPricing = (r: Row): Pricing => ({ free: r.free_subscribers, r10k: Number(r.rate_10k), r50k: Number(r.rate_50k), above: Number(r.rate_above) });

// Grille du mois en cours. Pas de repli sur des prix écrits dans le code : mieux vaut une erreur qu'un prix faux.
export const getPricing = cache(async (): Promise<Pricing> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("current_pricing").maybeSingle();
  if (error || !data) throw new Error(`current pricing unavailable: ${error?.code ?? "empty"}`);
  return toPricing(data as Row);
});
