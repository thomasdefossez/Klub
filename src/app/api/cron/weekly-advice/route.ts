import { NextResponse } from "next/server";
import { runWeeklyAdvice } from "@/lib/advice";
import { isCronRequest } from "@/lib/payment-reminders";

export const maxDuration = 300;

// Appelé chaque lundi par Vercel Cron (vercel.json), après les relances des abonnés. Tout autre appel est refusé.
export async function GET(request: Request) {
  if (!isCronRequest(request.headers.get("authorization"))) return new NextResponse(null, { status: 401 });
  try {
    const stats = await runWeeklyAdvice();
    console.info("weekly advice", stats);
    return NextResponse.json(stats);
  } catch (e) {
    console.error("weekly advice: run failed", e instanceof Error ? e.message : "unknown");
    return new NextResponse(null, { status: 500 });
  }
}
