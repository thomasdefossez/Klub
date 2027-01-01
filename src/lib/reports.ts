import "server-only";
import { getFormatter, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { commentCard } from "@/lib/report-ai";
import { buildReport, type ReportData, type Spec } from "@/lib/report-rules";
import { factsText, reportText, type NamedOffer } from "@/lib/report-view";
import { createClient } from "@/lib/supabase/server";

export type Card = { id: string; question: string; title: string; spec: unknown; analysis: string | null; next_step: string | null; analyzed_at: string };
export const MAX_QUESTION = 300;

/** Chiffres du média, lus avec les droits de la personne connectée. Une erreur ne doit jamais ressembler à des zéros. */
export async function reportSource(tenantId: string): Promise<{ data: ReportData; offers: NamedOffer[] }> {
  const supabase = await createClient();
  const [figures, offers] = await Promise.all([
    supabase.rpc("report_data", { p_tenant: tenantId }),
    supabase.from("offers").select("id, kind, name").eq("tenant_id", tenantId).order("created_at").order("id"),
  ]);
  if (figures.error || !figures.data || offers.error) throw new Error(`reports: ${figures.error?.code ?? offers.error?.code ?? "empty"}`);
  return { data: figures.data as ReportData, offers: (offers.data ?? []) as NamedOffer[] };
}

/** Commente une carte à partir des chiffres du jour. */
export async function analyse(tenantId: string, locale: Locale, i: { question: string; title: string; spec: Spec }) {
  const [{ data, offers }, f, t] = await Promise.all([reportSource(tenantId), getFormatter({ locale }), getTranslations({ locale })]);
  const facts = factsText(buildReport(data, offers, i.spec), data.days, reportText(f, t, offers), t);
  return commentCard({ question: i.question, title: i.title, facts, locale });
}
