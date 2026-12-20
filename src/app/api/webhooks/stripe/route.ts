import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/server-env";
import { stripe } from "@/lib/stripe";
import { handleStripeEvent } from "@/lib/stripe-webhooks";

/**
 * Webhook Stripe (événements de la plateforme et des comptes connectés).
 * SEC-05 : signature HMAC vérifiée avec une tolérance de 300 s avant tout traitement.
 */
export async function POST(request: Request) {
  const signature = request.headers.get("stripe-signature");
  if (!signature) return new NextResponse(null, { status: 400 });
  const payload = await request.text();
  let event;
  try {
    event = stripe().webhooks.constructEvent(payload, signature, serverEnv("STRIPE_WEBHOOK_SECRET"), 300);
  } catch {
    console.warn("stripe webhook: signature verification failed"); // aucune donnée du corps n'est journalisée
    return new NextResponse(null, { status: 400 });
  }
  try {
    const outcome = await handleStripeEvent(event);
    return NextResponse.json({ received: true, outcome });
  } catch {
    console.error(`stripe webhook: processing failed for ${event.type}`);
    return new NextResponse(null, { status: 500 }); // Stripe réessaiera
  }
}
