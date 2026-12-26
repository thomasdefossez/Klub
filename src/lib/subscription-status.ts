import type Stripe from "stripe";

export type Wanted = "active" | "paused" | "cancelled";
/** Ce qu'il faut écrire dans Klubo une fois Stripe à jour. `ended` : l'abonnement est déjà fini chez Stripe. */
export type StripeResult = { status: Wanted; cancelAtEnd: boolean } | "ended";

/**
 * Décision du média, appliquée chez Stripe. Même règle que la résiliation faite par le lecteur : la période payée va à
 * son terme. L'arrêt est immédiat seulement si l'accès est déjà coupé (impayé, suspendu, premier paiement jamais fait).
 */
export async function applyToStripe(stripe: Stripe, account: string, id: string, wanted: Wanted): Promise<StripeResult> {
  const opt = { stripeAccount: account };
  const sub: Stripe.Subscription = await stripe.subscriptions.retrieve(id, { expand: ["schedule"] }, opt);
  if (sub.status === "canceled" || sub.status === "incomplete_expired") return "ended";
  const paused = !!sub.pause_collection || sub.status === "paused";

  if (wanted === "cancelled") {
    if (paused || sub.status === "unpaid" || sub.status === "incomplete") {
      await stripe.subscriptions.cancel(id, {}, opt);
      return { status: "cancelled", cancelAtEnd: false };
    }
    if (!sub.cancel_at_period_end) {
      // Un changement de formule programmé est abandonné : Stripe l'exige avant de résilier.
      const schedule = sub.schedule && typeof sub.schedule === "object" && sub.schedule.status === "active" ? sub.schedule.id : null;
      if (schedule) await stripe.subscriptionSchedules.release(schedule, {}, opt);
      await stripe.subscriptions.update(id, { cancel_at_period_end: true }, opt);
    }
    return { status: "active", cancelAtEnd: true };
  }

  if (wanted === "paused") {
    // « void » : les factures qui tombent pendant la suspension sont annulées, jamais réclamées plus tard.
    if (!paused) await stripe.subscriptions.update(id, { pause_collection: { behavior: "void" } }, opt);
    return { status: "paused", cancelAtEnd: sub.cancel_at_period_end };
  }

  if (sub.status === "unpaid" || sub.status === "incomplete") return "ended"; // rien n'est payé : pas d'accès offert
  // Suspendu après une résiliation : on rouvre l'accès, mais la résiliation demandée reste. Jamais les deux d'un coup.
  if (paused) {
    if (sub.pause_collection) await stripe.subscriptions.update(id, { pause_collection: "" }, opt);
    return { status: "active", cancelAtEnd: sub.cancel_at_period_end };
  }
  if (sub.cancel_at_period_end) await stripe.subscriptions.update(id, { cancel_at_period_end: false }, opt);
  return { status: "active", cancelAtEnd: false };
}
