import { canEditSubscribers, getMembership } from "@/lib/dal";
import { csvCell } from "@/lib/csv";
import { createClient } from "@/lib/supabase/server";

type Row = { email: string; consented_at: string; consent_text: string; page: string | null; confirmed_at: string };

// GET /api/paywall/newsletter/export : les adresses confirmées de l'infolettre, en CSV, pour l'équipe connectée du média.
export async function GET() {
  const m = await getMembership();
  if (!m || !canEditSubscribers(m.role)) return new Response("Forbidden", { status: 403 });
  const supabase = await createClient();
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("newsletter_signups").select("email, consented_at, consent_text, page, confirmed_at").eq("tenant_id", m.tenant.id).not("confirmed_at", "is", null).order("email").range(from, from + 999);
    // Mieux vaut une erreur qu'un fichier incomplet qui a l'air complet.
    if (error) return new Response("Unavailable", { status: 503 });
    rows.push(...(data as Row[]));
    if (data.length < 1000) break;
  }
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "newsletter.export", tgt: String(rows.length) });
  const csv = [["email", "date", "consent", "page", "confirmed"], ...rows.map((r) => [r.email, r.consented_at, r.consent_text, r.page ?? "", r.confirmed_at])].map((l) => l.map(csvCell).join(";")).join("\r\n");
  return new Response(`\ufeff${csv}\r\n`, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="newsletter-${m.tenant.slug}.csv"`, "Cache-Control": "private, no-store" },
  });
}
