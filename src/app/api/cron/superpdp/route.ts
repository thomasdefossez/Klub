import { NextResponse } from "next/server";
import { isCronRequest } from "@/lib/payment-reminders";
import { syncAll } from "@/lib/superpdp";

export const maxDuration = 300;

// Appelé chaque matin par Vercel Cron (vercel.json), qui joint CRON_SECRET : relit l'état des factures électroniques.
export async function GET(request: Request) {
  if (!isCronRequest(request.headers.get("authorization"))) return new NextResponse(null, { status: 401 });
  try {
    const stats = await syncAll();
    console.info("superpdp", stats);
    return NextResponse.json(stats);
  } catch (e) {
    console.error("superpdp: run failed", e instanceof Error ? e.message : "unknown");
    return new NextResponse(null, { status: 500 });
  }
}
