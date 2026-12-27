import { NextResponse, type NextRequest } from "next/server";
import { MollieError, mollieConfigured, MollieNotConnected, validWebhook } from "@/lib/mollie";
import { checkPayment } from "@/lib/mollie-billing";
import { uuidSchema } from "@/lib/validation";

export const maxDuration = 60;

/**
 * Webhook Mollie : « quelque chose a changé pour ce paiement ». L'adresse est signée par Klubo, et l'état est relu chez Mollie
 * avec le compte du média : un appel inventé ne peut rien faire passer pour payé.
 */
export async function POST(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const tenant = q.get("t") ?? "", charge = q.get("c") ?? "";
  if (!mollieConfigured() || !uuidSchema.safeParse(tenant).success || !uuidSchema.safeParse(charge).success || !validWebhook(tenant, charge, q.get("s") ?? "")) return new NextResponse(null, { status: 400 });
  const id = new URLSearchParams((await request.text()).slice(0, 1000)).get("id") ?? "";
  if (!/^tr_[A-Za-z0-9]{1,60}$/.test(id)) return new NextResponse(null, { status: 400 });
  try {
    // Paiement créé à l'instant, pas encore rattaché : Mollie rappellera dans une minute
    if ((await checkPayment(tenant, charge, id)) === "early") return new NextResponse(null, { status: 503 });
  } catch (e) {
    if (e instanceof MollieNotConnected || (e instanceof MollieError && e.status === 404)) return NextResponse.json({ received: true });
    console.error("mollie webhook: processing failed", e instanceof Error ? e.message : "unknown");
    return new NextResponse(null, { status: 500 }); // Mollie réessaiera
  }
  return NextResponse.json({ received: true });
}
