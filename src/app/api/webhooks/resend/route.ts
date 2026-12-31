import { NextResponse } from "next/server";
import { deliveryOf, validSignature } from "@/lib/resend-rules";
import { adminClient } from "@/lib/supabase/admin";
import { uuidSchema } from "@/lib/validation";

// Remise des e-mails, annoncée par Resend. Même suivi que Brevo. Reste ouvert si l'envoi repasse chez Brevo : des nouvelles peuvent arriver après.
export async function POST(request: Request) {
  const secret = (process.env.RESEND_WEBHOOK_SECRET ?? "").trim();
  if (!secret) return new NextResponse(null, { status: 404 }); // pas encore réglé
  const raw = await request.text();
  if (raw.length > 100_000) return new NextResponse(null, { status: 400 });
  const h = request.headers;
  if (!validSignature({ id: h.get("svix-id"), timestamp: h.get("svix-timestamp"), signature: h.get("svix-signature") }, raw, secret)) return new NextResponse(null, { status: 401 });
  let body = null;
  try { body = JSON.parse(raw); } catch { return new NextResponse(null, { status: 400 }); }
  const news = deliveryOf(body);
  const id = uuidSchema.safeParse(news?.id);
  if (!news || !id.success) return NextResponse.json({ received: true });
  const { error } = await adminClient().rpc("record_email_delivery", { p_id: id.data, p_delivery: news.delivery, p_at: news.at.toISOString() } as never);
  if (error) {
    console.error("resend webhook", error.code);
    return new NextResponse(null, { status: 500 });
  }
  return NextResponse.json({ received: true });
}
