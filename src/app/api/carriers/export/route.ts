import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { csvCell } from "@/lib/csv";
import { getMembership } from "@/lib/dal";
import { canDeliver, getCarriers, getTotals } from "@/lib/delivery";
import { pickMonth } from "@/lib/delivery-rules";
import { parisDay } from "@/lib/options-rules";
import { createClient } from "@/lib/supabase/server";

// GET /api/carriers/export?m=2027-02 : ce qui revient à chaque porteur pour le mois, en CSV, pour la paie ou la comptabilité.
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const l = q.get("l");
  const locale = isLocale(l) ? l : defaultLocale;
  const m = await getMembership();
  if (!m || !(await canDeliver(m.tenant.id, m.role))) return new Response("Forbidden", { status: 403 });
  const month = pickMonth(q.get("m"), parisDay());
  const [t, carriers, totals] = await Promise.all([getTranslations({ locale, namespace: "delivery" }), getCarriers(m.tenant.id), getTotals(m.tenant.id, month)]);
  const supabase = await createClient();
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "delivery.export", tgt: month });
  const head = [t("col.month"), t("col.carrier"), t("col.rounds"), t("col.given"), t("col.notDelivered"), t("col.paid"), t("col.amountEur"), t("closed")];
  const euros = (cents: number) => (cents / 100).toFixed(2).replace(".", locale === "en" ? "." : ",");
  const rows = carriers.flatMap((c) => {
    const x = totals.get(c.id);
    return x ? [[month.slice(0, 7), c.name, x.rounds, x.copies, x.missed, x.copies - x.missed, euros(x.amount_cents), t(x.closed ? "yes" : "no")]] : [];
  });
  const csv = [head, ...rows].map((r) => r.map((v) => csvCell(String(v))).join(";")).join("\r\n");
  return new Response(`\ufeff${csv}\r\n`, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${m.tenant.slug}-${month.slice(0, 7)}.csv"`, "Cache-Control": "private, no-store" },
  });
}
