import { NextResponse } from "next/server";
import { StancerNotConnected } from "@/lib/stancer";
import { handleStancerEvent } from "@/lib/stancer-billing";
import { uuidSchema } from "@/lib/validation";

export const maxDuration = 60;

/** Appels de Stancer, une adresse par média. La signature est vérifiée, puis l'état est relu chez Stancer : le corps n'est jamais cru. */
export async function POST(request: Request, { params }: { params: Promise<{ tenant: string }> }) {
  const tenant = uuidSchema.safeParse((await params).tenant);
  const signature = request.headers.get("stancer-signature");
  if (!tenant.success || !signature) return new NextResponse(null, { status: 400 });
  const payload = await request.text();
  if (payload.length > 100_000) return new NextResponse(null, { status: 400 });
  try {
    const ok = await handleStancerEvent(tenant.data, signature, payload);
    if (!ok) console.warn("stancer webhook: signature verification failed");
    return ok ? NextResponse.json({ received: true }) : new NextResponse(null, { status: 400 });
  } catch (e) {
    if (e instanceof StancerNotConnected) return new NextResponse(null, { status: 404 }); // réessayé par Stancer, le temps de recoller la clé
    console.error("stancer webhook: processing failed", e instanceof Error ? e.message : "unknown");
    return new NextResponse(null, { status: 500 }); // Stancer réessaiera
  }
}
