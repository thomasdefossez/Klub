import { NextResponse, type NextRequest } from "next/server";
import { canEditSubscribers, getMembership } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { invoicePdf } from "@/lib/superpdp";
import { uuidSchema } from "@/lib/validation";

// PDF d'une facture électronique (Factur-X), lu chez Super PDP. Rôle vérifié ici et par la RLS.
export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = uuidSchema.safeParse((await params).id);
  const m = await getMembership();
  if (!m || !canEditSubscribers(m.role) || !id.success) return new NextResponse(null, { status: 404 });
  const supabase = await createClient();
  const { data } = await supabase.from("einvoices").select("number, superpdp_id").eq("id", id.data).eq("tenant_id", m.tenant.id).maybeSingle();
  if (!data?.superpdp_id) return new NextResponse(null, { status: 404 });
  try {
    return new NextResponse(await invoicePdf(m.tenant.id, data.superpdp_id), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${data.number}.pdf"`, "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    console.error("superpdp: pdf unavailable", e instanceof Error ? e.message : "unknown");
    return new NextResponse(null, { status: 502 });
  }
}
