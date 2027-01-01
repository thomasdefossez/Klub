import { NextResponse } from "next/server";
import { runPauses } from "@/lib/reader-pause";
import { isCronRequest } from "@/lib/payment-reminders";
import { adminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

// Appelé chaque nuit par Vercel Cron (vercel.json), qui joint CRON_SECRET, avant les échéances Stancer : début et fin des pauses, rappels avant la reprise.
export async function GET(request: Request) {
  if (!isCronRequest(request.headers.get("authorization"))) return new NextResponse(null, { status: 401 });
  try {
    // Ménage quotidien : les reçus fiscaux au-delà de la durée légale
    const { error } = await adminClient().rpc("purge_receipts");
    if (error) console.error("receipts: purge failed", error.message);
    const stats = await runPauses();
    console.info("pauses", stats);
    return NextResponse.json(stats);
  } catch (e) {
    console.error("pauses: run failed", e instanceof Error ? e.message : "unknown");
    return new NextResponse(null, { status: 500 });
  }
}
