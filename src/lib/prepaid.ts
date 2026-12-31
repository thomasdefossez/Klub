import "server-only";
import { isPeriod, type Period } from "@/lib/offers";
import type { Site } from "@/lib/paywall";
import type { Reader } from "@/lib/reader-account";
import { stripeLive } from "@/lib/server-env";
import { stancerStatus } from "@/lib/stancer";
import { adminClient } from "@/lib/supabase/admin";

// Abonné repris d'un autre outil : il a payé jusqu'à une date, et sa carte n'a pas suivi. Il l'enregistre ici, sans payer deux fois.

export type PrepaidOffer = { id: string; kind: Period; name: string | null; price_cents: number; print: boolean; stripe_price_id: string | null; stripe_price_cents: number | null };
export type Prepaid = { account: string; /** premier prélèvement */ firstPayment: Date; offers: PrepaidOffer[] };

const DAY = 864e5;

/** Ce qu'il peut choisir : son offre si elle est en vente, sinon celles de la page. `null` : rien à faire d'ici pour l'instant. */
export async function prepaid(site: Site, reader: Reader): Promise<Prepaid | null> {
  if (!reader.paidUntil || reader.status !== "active") return null;
  // Stripe veut 48 h d'avance au moins, et deux ans au plus
  const firstPayment = new Date(Math.max(Date.parse(reader.paidUntil), Date.now() + 2 * DAY + 3600_000));
  if (firstPayment.getTime() > Date.now() + 729 * DAY) return null;
  const db = adminClient();
  const [tenant, stripe, stancer, offers] = await Promise.all([
    db.from("tenants").select("suspended_at").eq("id", site.tenantId).maybeSingle(),
    db.from("stripe_accounts").select("account_id, charges_enabled").eq("tenant_id", site.tenantId).eq("livemode", stripeLive()).maybeSingle(),
    stancerStatus(site.tenantId),
    db.from("offers").select("id, kind, name, price_cents, print, link_only, stripe_price_id, stripe_price_cents").eq("tenant_id", site.tenantId).eq("active", true).gt("price_cents", 0).order("created_at").order("id"),
  ]);
  const failed = tenant.error ?? stripe.error ?? offers.error;
  if (failed) throw new Error(failed.message);
  const account = stripe.data as { account_id: string; charges_enabled: boolean } | null;
  if (!tenant.data || (tenant.data as { suspended_at: string | null }).suspended_at || !account?.charges_enabled || stancer?.ready) return null;
  const sold = ((offers.data ?? []) as (PrepaidOffer & { link_only: boolean })[]).filter((o) => isPeriod(o.kind));
  const mine = sold.filter((o) => o.id === reader.offerId);
  const list = mine.length ? mine : sold.filter((o) => !o.link_only);
  return list.length ? { account: account.account_id, firstPayment, offers: list } : null;
}
