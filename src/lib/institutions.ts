import "server-only";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { Institution } from "@/lib/institutions-rules";

// Accès institutions (option « institutions »). La base décide : voir les migrations 32 et 33.

/** Licences de ces abonnés (organisations), lues au nom de la personne connectée. Des nombres seulement, jamais les lecteurs. */
export async function getInstitutions(tenantId: string, subscribers: string[]): Promise<Institution[]> {
  if (!subscribers.length) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("institution_list", { p_tenant: tenantId, p_subscribers: subscribers });
  if (error) throw new Error(`institutions: ${error.code}`);
  return data as Institution[];
}

// ----- Côté lecteur : appelé par le paywall seulement -----

/** Une panne ici ne doit jamais bloquer les abonnés : elle est notée, et l'établissement n'est pas reconnu cette fois. */
async function call<T>(fn: string, args: Record<string, unknown>): Promise<T | null> {
  const { data, error } = await adminClient().rpc(fn as never, args as never);
  if (error) console.error(fn, error.code);
  return error ? null : (data as T);
}

/** Une licence est-elle ouverte ? Le paywall propose alors « Lire avec mon établissement ». */
export const institutionOffered = async (tenantId: string) => (await call<boolean>("institution_offered", { p_tenant: tenantId })) === true;

/** « yes » : l'e-mail finit comme une licence ouverte ; « busy » : trop de codes demandés pour ce domaine depuis une heure. */
export const institutionCode = (tenantId: string, email: string) => call<"yes" | "busy">("institution_code", { p_tenant: tenantId, p_email: email });

/** E-mail déjà vérifié : la place du lecteur, « full » si la licence est complète, null si aucun établissement. */
export async function joinInstitution(tenantId: string, email: string): Promise<{ id: string } | "full" | null> {
  const row = (await call<{ reader_id: string | null }[]>("institution_join", { p_tenant: tenantId, p_email: email }))?.[0];
  return !row ? null : row.reader_id ? { id: row.reader_id } : "full";
}

/** Relu à chaque appel : une licence coupée ou finie ferme l'accès tout de suite. `read` compte un article lu. */
export async function institutionAccess(tenantId: string, readerId: string, read: boolean) {
  return (await call<{ name: string; open: boolean }[]>("institution_access", { p_tenant: tenantId, p_reader: readerId, p_read: read }))?.[0] ?? null;
}

/** Lecteurs absents depuis 90 jours, chiffres de plus de 13 mois */
export async function purgeInstitutions() {
  await call("purge_institutions", {});
}
