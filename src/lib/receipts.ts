import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { receiptPdf, type Receipt } from "@/lib/receipt-pdf";
import { ISSUER_COLUMNS, receiptNumber } from "@/lib/receipt-rules";

/** PDF d'un reçu du registre. `db` décide des droits : celui du membre (RLS) ou celui du serveur. Null si le reçu n'est pas à ce média. */
export async function loadReceipt(db: SupabaseClient, tenantId: string, id: string): Promise<{ number: string; pdf: Uint8Array } | null> {
  const { data, error } = await db.from("donation_receipts")
    .select(`year, seq, payment_ref, donor_name, donor_address, amount_cents, paid_at, issued_at, livemode, cancelled_at, issuer:receipt_issuers(${ISSUER_COLUMNS}, signature)`)
    .eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const r = data as unknown as Receipt & { payment_ref: string };
  // Émis après un remboursement partiel : il cite le reçu qu'il remplace
  const { data: old, error: e } = await db.from("donation_receipts").select("year, seq").eq("payment_ref", r.payment_ref).eq("tenant_id", tenantId).lt("issued_at", r.issued_at).order("issued_at", { ascending: false }).limit(1).maybeSingle();
  if (e) throw new Error(e.message);
  return { number: receiptNumber(r), pdf: await receiptPdf({ ...r, replaces: old as Receipt["replaces"] }) };
}
