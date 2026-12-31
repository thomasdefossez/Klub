import "server-only";
import { checkAddress } from "@/lib/address";
import { hasOption } from "@/lib/options";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { addressSchema, recipientSchema } from "@/lib/validation";

// Envois papier (option « print »). La base décide qui est servi : voir mailing_candidates dans la migration 29.

/** Raisons de mettre un abonné de côté, de la plus facile à régler à celle où il n'y a rien à faire. */
export const ASIDE = ["address", "area", "missing", "unpaid", "holiday", "ended"] as const;
export type Aside = (typeof ASIDE)[number];

/** Numéros non reçus à traiter, ou null si le média n'a pas l'option : l'onglet est alors caché. */
export async function openReports(tenantId: string): Promise<number | null> {
  if (!(await hasOption(tenantId, "print"))) return null;
  const supabase = await createClient();
  const { count } = await supabase.from("mailing_lines").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).not("reported_at", "is", null).is("report_closed_at", null);
  return count ?? 0;
}

type Shipping = { name?: string | null; address?: { line1?: string | null; line2?: string | null; postal_code?: string | null; city?: string | null; country?: string | null } | null } | null | undefined;

/** Adresse donnée à Stripe pendant l'abonnement. Un échec ne bloque pas le paiement : l'abonné sera « sans adresse ». */
export async function saveShipping(tenantId: string, subscriberId: string, s: Shipping) {
  const a = s?.address;
  if (!a) return;
  try {
    const input = addressSchema.safeParse({ line1: a.line1 ?? "", line2: (a.line2 ?? "").slice(0, 100), postcode: a.postal_code ?? "", city: a.city ?? "", country: a.country ?? "" });
    if (!input.success) return console.error("shipping address", "invalid");
    await storeAddress(tenantId, subscriberId, input.data, recipientSchema.parse((s?.name ?? "").trim().slice(0, 80)));
  } catch (e) {
    console.error("shipping address", e instanceof Error ? e.name : "unknown");
  }
}

/** Écrit par le serveur au nom de l'abonné ; l'équipe, elle, passe par saveAddress et la RLS. */
export async function storeAddress(tenantId: string, subscriberId: string, input: ReturnType<typeof addressSchema.parse>, recipient: string) {
  const check = await checkAddress(input);
  const { error } = await adminClient().from("subscriber_addresses").upsert({
    subscriber_id: subscriberId, tenant_id: tenantId, ...input, ...check, recipient: recipient || null, checked_at: new Date().toISOString(),
  } as never);
  if (error) throw new Error(`address: ${error.code}`);
}

/** Noms et adresses des envois de plus de 12 mois */
export async function purgeMailings() {
  const { error } = await adminClient().rpc("purge_mailings" as never);
  if (error) console.error("mailings purge", error.code);
}
