import { canEditOffers, getMembership } from "@/lib/dal";
import { loadReceipt } from "@/lib/receipts";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

// PDF d'un reçu fiscal du registre, annulé ou non. Rôle vérifié ici et par la RLS.
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = uuidSchema.safeParse((await params).id);
  const m = await getMembership();
  if (!m || !canEditOffers(m.role) || !id.success) return new Response(null, { status: 404 });
  try {
    const r = await loadReceipt(await createClient(), m.tenant.id, id.data);
    if (!r) return new Response(null, { status: 404 });
    return new Response(Buffer.from(r.pdf), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="recu-fiscal-${r.number}.pdf"`, "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    console.error("receipt: pdf unavailable", e instanceof Error ? e.message : "unknown");
    return new Response(null, { status: 502 });
  }
}
