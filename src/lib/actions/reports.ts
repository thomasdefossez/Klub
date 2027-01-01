"use server";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale, type Locale } from "@/i18n/routing";
import { aiConfigured, aiFailure } from "@/lib/brand-ai";
import { canEditSubscribers, getMembership } from "@/lib/dal";
import { planCard } from "@/lib/report-ai";
import { cleanSpec } from "@/lib/report-rules";
import { analyse, MAX_QUESTION } from "@/lib/reports";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

export type ReportState = { error?: "forbidden" | "empty" | "impossible" | "full" | "quota" | "unavailable"; draft?: string; done?: number } | undefined;

const loc = (fd: FormData): Locale => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};
/** Une demande de plus ce mois-ci, si le média y a encore droit. */
async function allowed(tenantId: string, fresh: boolean): Promise<"full" | "quota" | "unavailable" | null> {
  const { data, error } = await adminClient().rpc("report_ask", { p_tenant: tenantId, p_new: fresh } as never);
  if (error) console.error("report ask", error.code);
  return data === "ok" ? null : data === "full" || data === "quota" ? data : "unavailable";
}

/** Une question → une carte : chiffres choisis par l'IA dans une liste fermée, calculés par Klubo, puis commentés. */
export async function askReport(_: ReportState, fd: FormData): Promise<ReportState> {
  const raw = fd.get("suggestion") ?? fd.get("question");
  const question = typeof raw === "string" ? raw.trim().slice(0, MAX_QUESTION) : "";
  const m = await getMembership();
  if (!m || !canEditSubscribers(m.role)) return { error: "forbidden", draft: question };
  if (!question) return { error: "empty" };
  if (!aiConfigured()) return { error: "unavailable", draft: question };
  const locale = loc(fd);
  const no = await allowed(m.tenant.id, true);
  if (no) return { error: no, draft: question };
  try {
    const plan = await planCard(question, locale);
    if (!plan || plan === "impossible") return { error: plan ?? "unavailable", draft: question };
    const title = plan.title || (await getTranslations({ locale }))(`report.metric.${plan.spec.metric}`);
    const comment = await analyse(m.tenant.id, locale, { question, title, spec: plan.spec });
    const { error } = await adminClient().from("report_cards").insert({ tenant_id: m.tenant.id, question, title, spec: plan.spec, analysis: comment?.analysis ?? null, next_step: comment?.next ?? null, locale } as never);
    if (error) throw new Error(`insert ${error.code}`);
  } catch (e) {
    console.error("report card", aiFailure(e));
    return { error: "unavailable", draft: question };
  }
  revalidatePath(`/${locale}/app/reports`);
  return { done: Date.now() };
}

/** Réécrit l'analyse d'une carte avec les chiffres du jour. L'ancienne reste si la nouvelle n'aboutit pas. */
export async function refreshReport(_: ReportState, fd: FormData): Promise<ReportState> {
  const m = await getMembership();
  const id = uuidSchema.safeParse(fd.get("id"));
  if (!m || !canEditSubscribers(m.role)) return { error: "forbidden" };
  if (!id.success || !aiConfigured()) return { error: "unavailable" };
  const locale = loc(fd);
  const { data } = await (await createClient()).from("report_cards").select("question, title, spec").eq("id", id.data).eq("tenant_id", m.tenant.id).maybeSingle();
  if (!data) return { error: "unavailable" };
  const no = await allowed(m.tenant.id, false);
  if (no) return { error: no };
  try {
    const comment = await analyse(m.tenant.id, locale, { question: data.question, title: data.title, spec: cleanSpec(data.spec) });
    if (!comment) return { error: "unavailable" };
    const { error } = await adminClient().from("report_cards").update({ analysis: comment.analysis, next_step: comment.next, locale, analyzed_at: new Date().toISOString() } as never).eq("id", id.data).eq("tenant_id", m.tenant.id);
    if (error) throw new Error(`update ${error.code}`);
  } catch (e) {
    console.error("report refresh", aiFailure(e));
    return { error: "unavailable" };
  }
  revalidatePath(`/${locale}/app/reports`);
  return { done: Date.now() };
}

/** Rôle vérifié par la RLS. */
export async function deleteReport(fd: FormData) {
  const m = await getMembership();
  const id = uuidSchema.safeParse(fd.get("id"));
  if (!m || !id.success) return;
  const { error } = await (await createClient()).from("report_cards").delete().eq("id", id.data).eq("tenant_id", m.tenant.id);
  if (error) console.error("report delete", error.code);
  revalidatePath(`/${loc(fd)}/app/reports`);
}
