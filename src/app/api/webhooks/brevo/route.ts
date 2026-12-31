import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { uuidSchema } from "@/lib/validation";

// Remise des e-mails, annoncée par Brevo. L'ouverture et les clics sont ignorés : la CNIL demande l'accord du lecteur pour les suivre.
const DELIVERY: Record<string, string> = {
  delivered: "delivered", soft_bounce: "soft_bounced", hard_bounce: "bounced", invalid_email: "bounced", error: "blocked", blocked: "blocked", spam: "spam",
};
const sha = (s: string) => createHash("sha256").update(s).digest();

export async function POST(request: Request) {
  const secret = (process.env.BREVO_WEBHOOK_SECRET ?? "").trim();
  if (secret.length < 24) return new NextResponse(null, { status: 404 }); // pas encore réglé
  if (!timingSafeEqual(sha(request.headers.get("authorization") ?? ""), sha(`Bearer ${secret}`))) return new NextResponse(null, { status: 401 });
  const raw = await request.text();
  if (raw.length > 100_000) return new NextResponse(null, { status: 400 });
  let body: Record<string, unknown> | null = null;
  try { body = JSON.parse(raw); } catch { /* corps illisible : 400 */ }
  if (!body || typeof body !== "object") return new NextResponse(null, { status: 400 });
  const delivery = typeof body.event === "string" && Object.hasOwn(DELIVERY, body.event) ? DELIVERY[body.event] : null;
  const id = uuidSchema.safeParse(body["X-Mailin-custom"]);
  // Autre événement, ou e-mail non suivi (code de connexion, invitation) : rien à noter
  if (!delivery || !id.success) return NextResponse.json({ received: true });
  const ts = Number(body.ts_event);
  const at = ts > 1.6e9 && ts * 1000 < Date.now() + 864e5 ? new Date(ts * 1000) : new Date();
  const { error } = await adminClient().rpc("record_email_delivery", { p_id: id.data, p_delivery: delivery, p_at: at.toISOString() } as never);
  if (error) {
    console.error("brevo webhook", error.code);
    return new NextResponse(null, { status: 500 });
  }
  return NextResponse.json({ received: true });
}
