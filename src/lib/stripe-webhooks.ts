import "server-only";
import type Stripe from "stripe";
import { adminClient } from "@/lib/supabase/admin";
import { stripe, syncAccount } from "@/lib/stripe";
import { recordDonation, refundDonation } from "@/lib/donations";
import { applyNewCard } from "@/lib/reader-card";
import { recordJourney } from "@/lib/activity";
import { markRecovered, openReminders, stopReminders } from "@/lib/payment-reminders";
import { saveShipping } from "@/lib/mailings";
import { sendSubscriberEmail } from "@/lib/subscriber-emails";
import { stripeLive } from "@/lib/server-env";

type Db = ReturnType<typeof adminClient>;
type Status = "active" | "paused" | "cancelled";

// Statut Stripe -> statut Klubo
function mapStatus(s: Stripe.Subscription.Status, paused: boolean): Status {
  if (paused || s === "paused") return "paused";
  if (s === "active" || s === "trialing" || s === "past_due") return "active";
  return "cancelled"; // canceled, unpaid, incomplete_expired, incomplete
}

async function tenantFor(db: Db, account: string | undefined) {
  if (!account) return null;
  const { data } = await db.from("stripe_accounts").select("tenant_id").eq("account_id", account).eq("livemode", stripeLive()).maybeSingle();
  return (data as { tenant_id: string } | null)?.tenant_id ?? null;
}

const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : x?.id ?? null);

/** Formule Klubo d'un abonnement. La métadonnée est modifiable dans le tableau de bord Stripe : la formule doit appartenir au client. */
async function offerOf(db: Db, tenantId: string, wanted: string | null | undefined): Promise<string | null> {
  if (!wanted || !/^[0-9a-f-]{36}$/i.test(wanted)) return null;
  const { data } = await db.from("offers").select("id").eq("id", wanted).eq("tenant_id", tenantId).maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

async function upsertFromSubscription(db: Db, tenantId: string, sub: Stripe.Subscription, account: string, email?: string | null, offerId?: string | null): Promise<string | null> {
  const item = sub.items.data[0];
  const periodEnd = item?.current_period_end ? new Date(item.current_period_end * 1000).toISOString() : null;
  const status = mapStatus(sub.status, !!sub.pause_collection);
  const fields = {
    status,
    current_period_end: periodEnd,
    cancel_at_period_end: sub.cancel_at_period_end,
    stripe_customer_id: idOf(sub.customer),
    price_cents: item?.price?.unit_amount ?? null,
  };
  const { data: existing } = await db.from("subscribers").select("id, paypal_subscription_id, stancer_subscription_id").eq("stripe_subscription_id", sub.id).maybeSingle();
  // Le prix en cours fait foi : il change avec la formule, la métadonnée de l'abonnement garde celle du départ.
  const current = await offerOf(db, tenantId, item?.price?.metadata?.klubo_offer_id);
  if (existing) {
    // Suspendu depuis Stripe : la pause choisie par l'abonné ne doit pas rouvrir l'accès à sa fin
    if (sub.pause_collection) await db.from("subscriber_pauses").delete().eq("subscriber_id", (existing as { id: string }).id).eq("subscription_id", sub.id);
    // La personne paie maintenant par PayPal ou Stancer : la fin de son ancien abonnement Stripe ne lui coupe pas l'accès
    const { paypal_subscription_id: paypal, stancer_subscription_id: stancer } = existing as { paypal_subscription_id: string | null; stancer_subscription_id: string | null };
    if ((paypal || stancer) && status === "cancelled") {
      const running = async (table: "paypal_subscriptions" | "stancer_subscriptions", id: string | null) => {
        if (!id) return false;
        const { data, error } = await db.from(table).select("id").eq("id", id).in("status", ["active", "late"]).maybeSingle();
        if (error) throw new Error(error.message);
        return !!data;
      };
      if ((await running("paypal_subscriptions", paypal)) || (await running("stancer_subscriptions", stancer))) {
        await db.from("subscribers").update({ stripe_subscription_id: null } as never).eq("id", (existing as { id: string }).id);
        return null;
      }
    }
    await db.from("subscribers").update({ ...fields, ...(current && { offer_id: current }) } as never).eq("id", (existing as { id: string }).id);
    return (existing as { id: string }).id;
  }
  const fromCheckout = !!email;
  if (!email) {
    const c = await stripe().customers.retrieve(idOf(sub.customer)!, {}, { stripeAccount: account });
    email = "deleted" in c && c.deleted ? null : (c as Stripe.Customer).email;
  }
  if (!email) return null;
  // Deux abonnements avec le même email : un événement sur l'ancien, ou sur un essai non payé, ne doit pas remplacer
  // celui qui est actif (sinon résilier le doublon couperait l'accès).
  if (!fromCheckout) {
    const { data: other } = await db.from("subscribers").select("stripe_subscription_id, paypal_subscription_id, stancer_subscription_id, status, started_at, import_id, free").eq("tenant_id", tenantId).eq("kind", "individual").eq("email", email.toLowerCase().slice(0, 120)).maybeSingle();
    const o = other as { stripe_subscription_id: string | null; paypal_subscription_id: string | null; stancer_subscription_id: string | null; status: Status; started_at: string; import_id: string | null; free: boolean } | null;
    // Repris d'un autre outil, ou accès offert : ni la fin de son ancien abonnement dans ce même compte Stripe, ni un essai non payé ne lui coupent l'accès ou ne lui écrivent
    if ((o?.import_id || o?.free) && (status !== "active" || sub.metadata?.klubo_tenant_id !== tenantId)) return null;
    if (o && (o.stripe_subscription_id || o.paypal_subscription_id || o.stancer_subscription_id) && o.status === "active" && (status !== "active" || sub.start_date * 1000 <= new Date(o.started_at).getTime())) return null;
  }
  const offer = current ?? (await offerOf(db, tenantId, offerId ?? sub.metadata?.klubo_offer_id));
  // Un abonné existant (même email dans le même compte) est rattaché plutôt que dupliqué.
  const { data: row } = await db.from("subscribers").upsert(
    {
      tenant_id: tenantId,
      email: email.toLowerCase().slice(0, 120),
      kind: "individual", // le contact d'une organisation peut aussi s'abonner pour lui-même
      offer_id: offer,
      stripe_subscription_id: sub.id,
      started_at: new Date(sub.start_date * 1000).toISOString(),
      source: "checkout",
      ...fields,
    } as never,
    { onConflict: "tenant_id,email,kind" },
  ).select("id").maybeSingle();
  return (row as { id: string } | null)?.id ?? null;
}

async function recordInvoice(db: Db, tenantId: string, inv: Stripe.Invoice, status: "paid" | "failed"): Promise<string | null> {
  const subId = idOf(inv.parent?.subscription_details?.subscription);
  if (!subId || !inv.id) return null;
  const { data: s } = await db.from("subscribers").select("id").eq("tenant_id", tenantId).eq("stripe_subscription_id", subId).maybeSingle();
  if (!s) return null;
  if (status === "paid" && inv.amount_paid === 0 && inv.billing_reason === "subscription_update") return (s as { id: string }).id; // échéance déplacée (pause, mois offert) : rien n'a été payé
  await db.from("payments").upsert(
    {
      tenant_id: tenantId,
      subscriber_id: (s as { id: string }).id,
      amount_cents: status === "paid" ? inv.amount_paid : inv.amount_due,
      currency: (inv.currency || "eur").toUpperCase(),
      status,
      provider: "stripe",
      provider_ref: inv.id,
      paid_at: new Date((inv.status_transitions?.paid_at ?? inv.created) * 1000).toISOString(),
    } as never,
    { onConflict: "provider,provider_ref" },
  );
  return (s as { id: string }).id;
}

/** Passage à l'annuel refusé par la banque : l'ancienne formule continue et reste payée, il n'y a rien à relancer. */
async function unpaidPlanChange(inv: Stripe.Invoice, account: string): Promise<boolean> {
  const subId = idOf(inv.parent?.subscription_details?.subscription);
  if (inv.billing_reason !== "subscription_update" || !subId) return false;
  const sub = await stripe().subscriptions.retrieve(subId, {}, { stripeAccount: account });
  return sub.status === "active";
}

/** Traite un événement Stripe déjà vérifié, une seule fois (SEC-05 : idempotence par identifiant d'événement). */
export async function handleStripeEvent(event: Stripe.Event): Promise<"processed" | "duplicate" | "ignored"> {
  // Une adresse de webhook réelle reçoit aussi les événements de test des comptes connectés : ils ne comptent pas.
  if (event.livemode !== stripeLive()) return "ignored";
  const db = adminClient();
  const { error: dup } = await db.from("webhook_events").insert({ provider: "stripe", event_id: event.id, type: event.type } as never);
  if (dup) {
    const { data } = await db.from("webhook_events").select("processed_at").eq("provider", "stripe").eq("event_id", event.id).maybeSingle();
    if ((data as { processed_at: string | null } | null)?.processed_at) return "duplicate";
  }

  let outcome: "processed" | "ignored" = "ignored";
  const account = event.account;
  if (event.type === "account.updated") {
    if (await syncAccount(event.data.object)) outcome = "processed";
  } else {
    const tenantId = await tenantFor(db, account);
    if (tenantId && account) {
      switch (event.type) {
        case "checkout.session.completed": {
          const s = event.data.object;
          if (s.mode === "subscription" && s.subscription) {
            const sub = await stripe().subscriptions.retrieve(idOf(s.subscription)!, {}, { stripeAccount: account });
            const subscriberId = await upsertFromSubscription(db, tenantId, sub, account, s.customer_details?.email ?? s.customer_email, s.metadata?.klubo_offer_id);
            // Stripe envoie souvent « invoice.paid » avant cet événement : l'abonné n'existait pas encore, le paiement n'a pas pu être noté
            const first = idOf(sub.latest_invoice);
            if (subscriberId && first) {
              const inv = await stripe().invoices.retrieve(first, {}, { stripeAccount: account });
              if (inv.status === "paid") await recordInvoice(db, tenantId, inv, "paid");
            }
            if (subscriberId) await saveShipping(tenantId, subscriberId, s.collected_information?.shipping_details);
            if (subscriberId) await recordJourney(tenantId, subscriberId, s.metadata);
            if (subscriberId) await sendSubscriberEmail({ tenantId, subscriberId, kind: "welcome", ref: sub.id, locale: sub.metadata?.klubo_locale ?? s.locale });
            outcome = "processed";
          } else if (s.mode === "setup") {
            // Nouvelle carte saisie depuis l'espace abonné (même si le lecteur a fermé la page avant le retour)
            if (await applyNewCard(account, tenantId, s)) outcome = "processed";
          } else if (s.mode === "payment") {
            if (await recordDonation(tenantId, s)) outcome = "processed";
          }
          break;
        }
        case "charge.refunded":
          if (await refundDonation(tenantId, event.data.object)) outcome = "processed";
          break;
        case "customer.subscription.created":
        case "customer.subscription.updated":
        case "customer.subscription.paused":
        case "customer.subscription.resumed":
          await upsertFromSubscription(db, tenantId, event.data.object, account);
          outcome = "processed";
          break;
        case "customer.subscription.deleted": {
          const sub = event.data.object;
          const subscriberId = await upsertFromSubscription(db, tenantId, sub, account);
          if (subscriberId) {
            await stopReminders(db, tenantId, subscriberId);
            await sendSubscriberEmail({ tenantId, subscriberId, kind: "ended", ref: sub.id, locale: sub.metadata?.klubo_locale });
          }
          outcome = "processed";
          break;
        }
        case "invoice.paid": {
          const inv = event.data.object;
          await recordInvoice(db, tenantId, inv, "paid");
          if (inv.id) await markRecovered(db, tenantId, inv.id);
          outcome = "processed";
          break;
        }
        case "invoice.payment_failed": {
          const inv = event.data.object;
          if (await unpaidPlanChange(inv, account)) break;
          const subscriberId = await recordInvoice(db, tenantId, inv, "failed");
          if (subscriberId && inv.id) {
            await openReminders(db, { tenantId, subscriberId, invoiceId: inv.id, amountCents: inv.amount_due, failedAt: event.created * 1000 });
            await sendSubscriberEmail({
              tenantId,
              subscriberId,
              kind: "payment_failed",
              ref: inv.id,
              locale: inv.parent?.subscription_details?.metadata?.klubo_locale,
              amountCents: inv.amount_due,
              currency: inv.currency,
              payUrl: inv.hosted_invoice_url,
            });
          }
          outcome = "processed";
          break;
        }
      }
    }
  }
  await db.from("webhook_events").update({ processed_at: new Date().toISOString() } as never).eq("provider", "stripe").eq("event_id", event.id);
  return outcome;
}
