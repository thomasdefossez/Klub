import "server-only";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { subscribeUrl } from "@/lib/paywall-config";
import type { ReaderSub } from "@/lib/reader-account";
import { sendPauseReminder } from "@/lib/reader-mail";
import { stripe } from "@/lib/stripe";
import { stripeLive } from "@/lib/server-env";
import { adminClient } from "@/lib/supabase/admin";

// Pause demandée par l'abonné à la résiliation. Chez Stripe, l'échéance recule (période d'essai jusqu'à la reprise) ; chez Stancer,
// Klubo tient le calendrier. L'accès, lui, est coupé par la base entre les deux dates : voir keep_pause (migration 65).

export type Pause = { subscriber_id: string; tenant_id: string; provider: "stripe" | "stancer"; subscription_id: string; starts_at: string; ends_at: string; locale: string };
const COLUMNS = "subscriber_id, tenant_id, provider, subscription_id, starts_at, ends_at, locale";
const seconds = (d: string) => Math.floor(Date.parse(d) / 1000);
const check = <T>({ data, error }: { data: T; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data;
};

export const readPause = async (subscriberId: string) =>
  check(await adminClient().from("subscriber_pauses").select(COLUMNS).eq("subscriber_id", subscriberId).eq("replaced", false).gt("ends_at", new Date().toISOString()).maybeSingle()) as unknown as Pause | null;

/** L'abonnement tel que le lecteur doit le voir. Pendant la pause, rien n'est payé : résilier arrête tout de suite. */
export function applyPause(s: ReaderSub, p: Pause | null, now: number): ReaderSub {
  if (!p || p.subscription_id !== s.id || s.state !== "active") return s;
  const pause = { from: seconds(p.starts_at), until: seconds(p.ends_at) };
  const begun = pause.from <= now;
  return { ...s, pause, until: pause.from, state: begun ? "paused" : "active", unpaid: begun, switchable: false, stayable: false };
}

/**
 * Met fin à la pause. `stop` : l'abonné ou le média résilie. Pas encore commencée : l'échéance d'origine revient.
 * Commencée : l'abonnement reprend et se paie aujourd'hui, ou s'arrête aussitôt.
 */
export async function endPause(p: Pause, account: string | null, stop: boolean): Promise<"active" | "ended"> {
  if (p.provider === "stancer") {
    const r = check(await adminClient().rpc("stancer_unpause", { p_tenant: p.tenant_id, p_sub: p.subscription_id, p_stop: stop } as never)) as "active" | "ended" | null;
    if (!r) throw new Error("no pause");
    return r;
  }
  if (!account) throw new Error("no account");
  const opt = { stripeAccount: account };
  const from = seconds(p.starts_at);
  const begun = from <= Date.now() / 1000 + 60;
  if (begun && stop) await stripe().subscriptions.cancel(p.subscription_id, {}, opt);
  else await stripe().subscriptions.update(p.subscription_id, { trial_end: begun ? "now" : from, proration_behavior: "none" }, opt);
  const db = adminClient();
  check(await db.from("subscriber_pauses").delete().eq("subscriber_id", p.subscriber_id).eq("subscription_id", p.subscription_id));
  // Tout de suite, sans attendre l'appel de Stripe
  if (begun) check(await db.from("subscribers").update({ status: stop ? "cancelled" : "active" } as never).eq("id", p.subscriber_id).eq("stripe_subscription_id", p.subscription_id).eq("status", "paused"));
  return begun && stop ? "ended" : "active";
}

const DAY = 864e5;
/** Passage quotidien : pauses qui commencent ou finissent, rappel une semaine avant la reprise, ancien abonnement de qui s'est réabonné. */
export async function runPauses() {
  const db = adminClient();
  const stats = { ...(check(await db.rpc("pauses_tick")) as unknown as { started: number; ended: number }), told: 0, stopped: 0, errors: 0 };

  // Réabonné pendant sa pause : sans ceci, l'ancien abonnement reprendrait et la personne paierait deux fois
  const old = check(await db.from("subscriber_pauses").select(COLUMNS).eq("replaced", true).limit(500)) as unknown as Pause[];
  for (const p of old) {
    try {
      if (p.provider === "stancer") check(await db.rpc("stancer_stop", { p_sub: p.subscription_id } as never));
      else {
        const acc = check(await db.from("stripe_accounts").select("account_id").eq("tenant_id", p.tenant_id).eq("livemode", stripeLive()).maybeSingle()) as { account_id: string } | null;
        if (!acc) continue;
        const opt = { stripeAccount: acc.account_id };
        if ((await stripe().subscriptions.retrieve(p.subscription_id, {}, opt)).status !== "canceled") await stripe().subscriptions.cancel(p.subscription_id, {}, opt);
      }
      check(await db.from("subscriber_pauses").delete().eq("subscriber_id", p.subscriber_id));
      stats.stopped++;
    } catch (e) {
      stats.errors++;
      console.error("pause: old subscription not stopped", e instanceof Error ? e.message : "unknown");
    }
  }

  const soon = check(await db.from("subscriber_pauses").select(`${COLUMNS}, subscribers!inner(email, price_cents), tenants!inner(name, slug)`).eq("replaced", false).eq("told", false)
    .lte("ends_at", new Date(Date.now() + 7 * DAY).toISOString()).order("ends_at").limit(500)) as unknown as (Pause & { subscribers: { email: string; price_cents: number | null }; tenants: { name: string; slug: string } })[];
  for (const p of soon) {
    const locale = isLocale(p.locale) ? p.locale : defaultLocale;
    const site = { tenantId: p.tenant_id, ...p.tenants };
    const sent = await sendPauseReminder({ site, reader: { id: p.subscriber_id, email: p.subscribers.email }, locale, urls: { absolute: `${await subscribeUrl(site, locale)}/account` } }, new Date(p.ends_at), p.subscribers.price_cents);
    if (!sent) continue; // nouvel essai demain
    await db.from("subscriber_pauses").update({ told: true } as never).eq("subscriber_id", p.subscriber_id);
    stats.told++;
  }
  return stats;
}
