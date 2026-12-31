import "server-only";
import type { Site } from "@/lib/paywall";
import type { Reader, ReaderSub } from "@/lib/reader-account";
import { releaseSchedule, selling } from "@/lib/reader-plan";
import { CHEAPER_COLUMNS, isReason, RETENTION_COLUMNS, stayFor, type CheaperOffer, type Reason, type RetentionSettings, type Stay } from "@/lib/retention-rules";
import { stripe } from "@/lib/stripe";
import { adminClient } from "@/lib/supabase/admin";
import { uuidSchema } from "@/lib/validation";
import type { Locale } from "@/i18n/routing";

// Ce que le média propose à un abonné qui résilie, et ce qui se passe quand il accepte. Règles : src/lib/retention-rules.ts.

const check = <T>({ data, error }: { data: T; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data;
};

/** Réglages du média, ou `null` si la question est coupée. */
export async function retentionOf(tenantId: string): Promise<RetentionSettings | null> {
  const s = check(await adminClient().from("retention_settings").select(RETENTION_COLUMNS).eq("tenant_id", tenantId).maybeSingle()) as unknown as RetentionSettings | null;
  return s?.enabled ? s : null;
}

/** Le geste à proposer à ce lecteur, pour cette raison. */
export async function findStay(site: Site, reader: Pick<Reader, "id">, sub: ReaderSub, reason: Reason): Promise<Stay | null> {
  const settings = await retentionOf(site.tenantId);
  if (!settings || !sub.stayable) return null;
  const db = adminClient();
  const mine = uuidSchema.safeParse(sub.offerId);
  const [open, offer, current, given] = await Promise.all([
    selling(site, sub.provider),
    settings.offer_id ? db.from("offers").select(CHEAPER_COLUMNS).eq("id", settings.offer_id).eq("tenant_id", site.tenantId).eq("active", true).gt("price_cents", 0).maybeSingle().then(check) : null,
    mine.success ? db.from("offers").select("print").eq("id", mine.data).eq("tenant_id", site.tenantId).maybeSingle().then(check) : null,
    db.from("cancel_answers").select("outcome").eq("subscriber_id", reader.id).in("outcome", ["pause", "month"]).gt("at", new Date(Date.now() - 366 * 864e5).toISOString()).then(check),
  ]);
  if (!open) return null;
  return stayFor({
    settings, reason, sub, offer: offer as unknown as CheaperOffer | null, paper: !!(current as { print: boolean } | null)?.print,
    used: ((given ?? []) as unknown as { outcome: string }[]).map((x) => x.outcome), now: Date.now() / 1000,
  });
}

type Kind = "pause" | "month" | "cheaper";
const claim = async (tenantId: string, subscriberId: string, reason: Reason, outcome: Kind, confirmed: boolean) =>
  check(await adminClient().rpc("retention_claim", { p_tenant: tenantId, p_subscriber: subscriberId, p_reason: reason, p_outcome: outcome, p_confirmed: confirmed } as never)) as string | null;
export const claimCheaper = (tenantId: string, subscriberId: string, reason: Reason, confirmed: boolean) => claim(tenantId, subscriberId, reason, "cheaper", confirmed);
/** Le prestataire a refusé : le geste n'a pas eu lieu. */
export async function release(id: string) {
  const { error } = await adminClient().from("cancel_answers").delete().eq("id", id);
  if (error) console.error("retention: claim left", error.message);
}

type Context = { site: Site; reader: Reader; sub: ReaderSub; account: string | null; locale: Locale };
/** Mois offert ou pause : la prochaine échéance recule. Faux si le geste n'est plus possible. */
export async function acceptPostpone(c: Context, kind: "pause" | "month", reason: Reason, until: number): Promise<boolean> {
  const id = await claim(c.site.tenantId, c.reader.id, reason, kind, true);
  if (!id) return false;
  const db = adminClient();
  try {
    if (c.sub.provider === "stancer") {
      const day = new Date(until * 1000).toISOString().slice(0, 10);
      const done = check(await db.rpc("stancer_stay", { p_tenant: c.site.tenantId, p_sub: c.sub.id, p_kind: kind, p_until: day } as never)) as unknown as boolean;
      if (!done) await release(id);
      return done;
    }
    if (c.account === null) throw new Error("provider");
    // La pause d'abord : elle ne coupe rien avant sa date, alors que l'inverse offrirait des mois d'accès
    if (kind === "pause") {
      const iso = (s: number) => new Date(s * 1000).toISOString();
      check(await db.from("subscriber_pauses").insert({ subscriber_id: c.reader.id, tenant_id: c.site.tenantId, provider: "stripe", subscription_id: c.sub.id, starts_at: iso(c.sub.until!), ends_at: iso(until), locale: c.locale } as never));
    }
    await releaseSchedule(c.account, c.sub);
    // Méthode de Stripe pour déplacer une échéance sans rien débiter : https://docs.stripe.com/billing/subscriptions/billing-cycle
    await stripe().subscriptions.update(c.sub.id, { trial_end: until, proration_behavior: "none" }, { stripeAccount: c.account, idempotencyKey: `stay-${id}` });
    return true;
  } catch (e) {
    if (kind === "pause" && c.sub.provider === "stripe") await db.from("subscriber_pauses").delete().eq("subscriber_id", c.reader.id).eq("subscription_id", c.sub.id);
    await release(id);
    throw e;
  }
}

/** Accord reçu chez PayPal pour l'offre moins chère. Vrai si le lecteur venait bien de la page de résiliation. */
export async function confirmCheaper(tenantId: string, subscriberId: string): Promise<boolean> {
  const rows = check(await adminClient().from("cancel_answers").update({ confirmed: true } as never).eq("tenant_id", tenantId).eq("subscriber_id", subscriberId).eq("confirmed", false).select("id")) as unknown[];
  return rows.length > 0;
}

/** Résilié, avec ou sans raison. Un chiffre perdu ne doit jamais gêner une résiliation. */
export async function recordLeft(tenantId: string, subscriberId: string, reason: unknown) {
  const { error } = await adminClient().from("cancel_answers").insert({ tenant_id: tenantId, subscriber_id: subscriberId, reason: isReason(reason) ? reason : null, outcome: "left" } as never);
  if (error) console.error("retention: answer lost", error.message);
}
/** Le lecteur revient sur sa résiliation : il n'est pas parti. */
export async function forgetLeft(tenantId: string, subscriberId: string) {
  const db = adminClient();
  const { data } = await db.from("cancel_answers").select("id").eq("tenant_id", tenantId).eq("subscriber_id", subscriberId).eq("outcome", "left").order("at", { ascending: false }).limit(1).maybeSingle();
  if (data) await db.from("cancel_answers").delete().eq("id", (data as { id: string }).id);
}
