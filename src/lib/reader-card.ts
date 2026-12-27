import "server-only";
import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";

const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : x?.id ?? null);

/**
 * Applique une carte saisie sur Stripe Checkout (mode « setup ») à l'abonnement, puis relance la facture impayée s'il y en a une.
 * Appelée par le webhook ET au retour du lecteur : rejouable sans effet de bord.
 */
export async function applyNewCard(account: string, tenantId: string, session: Stripe.Checkout.Session): Promise<boolean> {
  const m = session.metadata ?? {};
  const customer = idOf(session.customer);
  const setupId = idOf(session.setup_intent);
  const subId = m.klubo_subscription_id;
  if (session.mode !== "setup" || session.status !== "complete" || m.klubo_tenant_id !== tenantId || !subId || !customer || !setupId) return false;
  const opt = { stripeAccount: account };
  const [setup, sub] = await Promise.all([stripe().setupIntents.retrieve(setupId, {}, opt), stripe().subscriptions.retrieve(subId, {}, opt)]);
  const card = idOf(setup.payment_method);
  if (setup.status !== "succeeded" || !card || idOf(sub.customer) !== customer || sub.status === "canceled" || sub.status === "incomplete_expired") return false;

  // Une page de retour rechargée plus tard ne doit pas remettre une ancienne carte.
  const applied = Number(sub.metadata?.klubo_card_at ?? 0);
  if (session.created < applied) return false;
  if (session.created > applied || idOf(sub.default_payment_method) !== card) {
    await stripe().subscriptions.update(subId, { default_payment_method: card, metadata: { klubo_card_at: String(session.created) } }, opt);
  }
  if (sub.status === "past_due" || sub.status === "unpaid") {
    const open = await stripe().invoices.list({ subscription: subId, status: "open", limit: 1 }, opt);
    const inv = open.data[0];
    if (inv?.id) {
      try {
        await stripe().invoices.pay(inv.id, { payment_method: card }, { ...opt, idempotencyKey: `pay-${inv.id}-${setupId}` });
      } catch {
        // Carte refusée ou validation bancaire demandée : la facture reste « à régler » dans l'espace abonné.
        console.warn("reader card: open invoice still unpaid");
      }
    }
  }
  return true;
}
