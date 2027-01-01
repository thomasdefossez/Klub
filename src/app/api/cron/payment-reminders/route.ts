import { NextResponse } from "next/server";
import { purgeActivity } from "@/lib/activity";
import { purgeAssistant } from "@/lib/assistant";
import { purgeDemos } from "@/lib/demos";
import { purgeGifts } from "@/lib/gifts";
import { endImports } from "@/lib/imports";
import { purgeInstitutions } from "@/lib/institutions";
import { endFreeAccess } from "@/lib/free-access";
import { purgeMailings } from "@/lib/mailings";
import { purgeNewsletter } from "@/lib/newsletter";
import { passDaily } from "@/lib/pass";
import { isCronRequest, runReminders } from "@/lib/payment-reminders";

export const maxDuration = 300;

// Appelé chaque matin par Vercel Cron (vercel.json), qui joint CRON_SECRET. Tout autre appel est refusé.
export async function GET(request: Request) {
  if (!isCronRequest(request.headers.get("authorization"))) return new NextResponse(null, { status: 401 });
  await purgeActivity().catch(() => console.error("activity purge", "unavailable"));
  await purgeAssistant().catch(() => console.error("assistant purge", "unavailable"));
  await purgeNewsletter().catch(() => console.error("newsletter purge", "unavailable"));
  await purgeGifts().catch(() => console.error("gifts purge", "unavailable"));
  await purgeInstitutions().catch(() => console.error("institutions purge", "unavailable"));
  await endFreeAccess().catch(() => console.error("free access end", "unavailable"));
  await endImports().catch(() => console.error("imports end", "unavailable"));
  await purgeMailings().catch(() => console.error("mailings purge", "unavailable"));
  await purgeDemos().catch(() => console.error("demos purge", "unavailable"));
  await passDaily().catch((e) => console.error("pass daily", e instanceof Error ? e.message : "unavailable"));
  try {
    const stats = await runReminders();
    console.info("payment reminders", stats);
    return NextResponse.json(stats);
  } catch (e) {
    console.error("payment reminders: run failed", e instanceof Error ? e.message : "unknown");
    return new NextResponse(null, { status: 500 });
  }
}
