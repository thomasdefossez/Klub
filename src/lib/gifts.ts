import "server-only";
import { articleKey } from "@/lib/meter";
import { GIFT_LINK_DAYS, GIFT_SEATS } from "@/lib/paywall-settings";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Offrir un article : l'abonné envoie lui-même le lien, l'ami lit contre son e-mail.
// Le nombre de liens et de places est compté dans la base (migration article_gifts), sous verrou.

export type Gift = { state: "ok"; id: string; expires_at: string; seats: number; remaining: number } | { state: "limit"; per_month: number } | { state: "off" };

export async function createGift(tenantId: string, subscriberId: string, page: unknown): Promise<Gift> {
  const key = articleKey(page);
  if (!key) return { state: "off" };
  const { data, error } = await adminClient().rpc("article_gift_create" as never, { p_tenant: tenantId, p_subscriber: subscriberId, p_key: key, p_days: GIFT_LINK_DAYS, p_seats: GIFT_SEATS } as never);
  if (error) console.error("gift create", error.code);
  return (data as Gift[] | null)?.[0] ?? { state: "off" };
}

/** Sans e-mail : le lien est-il encore bon ? Avec : prend une place. */
export async function openGift(tenantId: string, gift: unknown, page: unknown, email: string | null): Promise<boolean> {
  const key = articleKey(page);
  if (!key || typeof gift !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(gift)) return false;
  const { data, error } = await adminClient().rpc("article_gift_open" as never, { p_tenant: tenantId, p_gift: gift, p_key: key, p_email: email } as never);
  if (error) console.error("gift open", error.code);
  return (data as boolean | null) === true;
}

export type GiftStats = { gifts: number; readers: number; subscribed: number };
/** Totaux des 12 derniers mois (les plus anciens sont effacés). */
export async function giftStats(tenantId: string): Promise<GiftStats | null> {
  const { data, error } = await (await createClient()).rpc("article_gift_stats", { p_tenant: tenantId });
  if (error) console.error("gift stats", error.code);
  return (data as GiftStats[] | null)?.[0] ?? null;
}

export async function purgeGifts() {
  const limit = new Date();
  limit.setFullYear(limit.getFullYear() - 1);
  const { error } = await adminClient().from("article_gifts").delete().lt("created_at", limit.toISOString());
  if (error) console.error("gifts purge", error.code);
}
