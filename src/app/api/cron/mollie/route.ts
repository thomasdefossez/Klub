import { NextResponse } from "next/server";
import { runMollie } from "@/lib/mollie-billing";
import { isCronRequest } from "@/lib/payment-reminders";

export const maxDuration = 300;

// Appelé chaque matin par Vercel Cron (vercel.json), qui joint CRON_SECRET : demande les échéances du jour aux abonnés payés par Mollie.
export async function GET(request: Request) {
  if (!isCronRequest(request.headers.get("authorization"))) return new NextResponse(null, { status: 401 });
  try {
    const stats = await runMollie();
    console.info("mollie", stats);
    return NextResponse.json(stats);
  } catch (e) {
    console.error("mollie: run failed", e instanceof Error ? e.message : "unknown");
    return new NextResponse(null, { status: 500 });
  }
}
