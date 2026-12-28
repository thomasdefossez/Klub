import { NextResponse } from "next/server";
import { PayPalNotConnected } from "@/lib/paypal";
import { handlePayPalEvent } from "@/lib/paypal-billing";
import { uuidSchema } from "@/lib/validation";

export const maxDuration = 60;

/** Appels de PayPal, une adresse par média. La signature est vérifiée par PayPal, puis l'état est relu : le corps n'est jamais cru. */
export async function POST(request: Request, { params }: { params: Promise<{ tenant: string }> }) {
  const tenant = uuidSchema.safeParse((await params).tenant);
  if (!tenant.success || !request.headers.get("paypal-transmission-sig")) return new NextResponse(null, { status: 400 });
  const payload = await request.text();
  if (payload.length > 100_000) return new NextResponse(null, { status: 400 });
  try {
    JSON.parse(payload);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  try {
    const ok = await handlePayPalEvent(tenant.data, request.headers, payload);
    if (!ok) console.warn("paypal webhook: signature verification failed");
    return ok ? NextResponse.json({ received: true }) : new NextResponse(null, { status: 400 });
  } catch (e) {
    if (e instanceof PayPalNotConnected) return new NextResponse(null, { status: 404 }); // réessayé par PayPal pendant 3 jours, le temps de recoller les clés
    console.error("paypal webhook: processing failed", e instanceof Error ? e.message : "unknown");
    return new NextResponse(null, { status: 500 }); // PayPal réessaiera
  }
}
