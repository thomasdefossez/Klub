import { NextResponse } from "next/server";
import { runBilling } from "@/lib/klubo-billing";
import { isCronRequest } from "@/lib/payment-reminders";

export const maxDuration = 300;

// Appelé chaque matin par Vercel Cron (vercel.json), qui joint CRON_SECRET. Tout autre appel est refusé.
export async function GET(request: Request) {
  if (!isCronRequest(request.headers.get("authorization"))) return new NextResponse(null, { status: 401 });
  try {
    const stats = await runBilling();
    console.info("klubo billing", stats);
    return NextResponse.json(stats);
  } catch (e) {
    console.error("klubo billing: run failed", e instanceof Error ? e.message : "unknown");
    return new NextResponse(null, { status: 500 });
  }
}
