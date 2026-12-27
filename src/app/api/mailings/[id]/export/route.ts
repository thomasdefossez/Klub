import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { canEditSubscribers, getMembership } from "@/lib/dal";
import { csvCell } from "@/lib/csv";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

type Row = { recipient: string; line1: string; line2: string | null; postcode: string; city: string; country: string };

// GET /api/mailings/<id>/export : la liste figée d'un envoi, en CSV, pour l'imprimeur ou le routeur. Sans les exemplaires des porteurs. Triée par pays puis code postal.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const l = new URL(request.url).searchParams.get("l");
  const locale = isLocale(l) ? l : defaultLocale;
  const m = await getMembership();
  if (!m || !canEditSubscribers(m.role)) return new Response("Forbidden", { status: 403 });
  if (!uuidSchema.safeParse(id).success) return new Response("Not found", { status: 404 });
  const supabase = await createClient();
  const { data: mailing } = await supabase.from("mailings").select("ship_on, copies").eq("id", id).eq("tenant_id", m.tenant.id).eq("status", "ready").maybeSingle();
  if (!mailing) return new Response("Not found", { status: 404 });
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("mailing_lines").select("recipient, line1, line2, postcode, city, country").eq("mailing_id", id).is("sector_id", null).order("country").order("postcode").order("id").range(from, from + 999);
    // Mieux vaut une erreur qu'un fichier incomplet qui a l'air complet.
    if (error) return new Response("Unavailable", { status: 503 });
    rows.push(...(data as Row[]));
    if (data.length < 1000) break;
  }
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "mailing.export", tgt: id });
  const t = await getTranslations({ locale, namespace: "mailing.csv" });
  const names = new Intl.DisplayNames([locale], { type: "region" });
  const head = (["name", "line1", "line2", "postcode", "city", "country", "copies"] as const).map((k) => t(k));
  const csv = [head, ...rows.map((r) => [r.recipient, r.line1, r.line2 ?? "", r.postcode, r.city, names.of(r.country) ?? r.country, "1"])].map((c) => c.map(csvCell).join(";")).join("\r\n");
  return new Response(`\ufeff${csv}\r\n`, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${m.tenant.slug}-${mailing.ship_on}.csv"`, "Cache-Control": "private, no-store" },
  });
}
