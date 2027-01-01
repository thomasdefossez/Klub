import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { csvCell } from "@/lib/csv";
import { canEditOffers, getMembership } from "@/lib/dal";
import { receiptNumber } from "@/lib/receipt-rules";
import { createClient } from "@/lib/supabase/server";

type Row = { year: number; seq: number; donor_name: string; donor_address: string; amount_cents: number; paid_at: string; issued_at: string; cancelled_at: string | null; payment_ref: string; livemode: boolean };

// GET /api/donations/receipts : tout le registre des reçus fiscaux, annulés compris, en CSV.
export async function GET(request: Request) {
  const l = new URL(request.url).searchParams.get("l");
  const locale = isLocale(l) ? l : defaultLocale;
  const m = await getMembership();
  if (!m || !canEditOffers(m.role)) return new Response("Forbidden", { status: 403 });
  const supabase = await createClient();
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("donation_receipts").select("year, seq, donor_name, donor_address, amount_cents, paid_at, issued_at, cancelled_at, payment_ref, livemode").eq("tenant_id", m.tenant.id).order("year").order("seq").range(from, from + 999);
    // Mieux vaut une erreur qu'un registre incomplet qui a l'air complet.
    if (error) return new Response("Unavailable", { status: 503 });
    rows.push(...(data as Row[]));
    if (data.length < 1000) break;
  }
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "donations.receipts_export", tgt: null });
  const t = await getTranslations({ locale, namespace: "receipt.csv" });
  const day = (iso: string | null) => (iso ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date(iso)) : "");
  const head = (["number", "donor", "address", "amount", "paid", "issued", "cancelled", "ref", "test"] as const).map((k) => t(k));
  const csv = [head, ...rows.map((r) => [receiptNumber(r), r.donor_name, r.donor_address.replace(/\n/g, ", "), (r.amount_cents / 100).toFixed(2).replace(".", locale === "en" ? "." : ","), day(r.paid_at), day(r.issued_at), day(r.cancelled_at), r.payment_ref, r.livemode ? "" : "x"])]
    .map((c) => c.map(csvCell).join(";")).join("\r\n");
  return new Response(`\ufeff${csv}\r\n`, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${m.tenant.slug}-recus-fiscaux.csv"`, "Cache-Control": "private, no-store" },
  });
}
