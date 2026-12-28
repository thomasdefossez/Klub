import { NextResponse } from "next/server";
import { isCronRequest } from "@/lib/payment-reminders";
import { runPayPal } from "@/lib/paypal-billing";

export const maxDuration = 300;

// Appelé chaque nuit par Vercel Cron (vercel.json), qui joint CRON_SECRET, avant les relances : fins de période et appels de PayPal perdus.
export async function GET(request: Request) {
  if (!isCronRequest(request.headers.get("authorization"))) return new NextResponse(null, { status: 401 });
  try {
    const stats = await runPayPal();
    console.info("paypal", stats);
    return NextResponse.json(stats);
  } catch (e) {
    console.error("paypal: run failed", e instanceof Error ? e.message : "unknown");
    return new NextResponse(null, { status: 500 });
  }
}
