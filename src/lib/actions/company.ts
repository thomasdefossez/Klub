"use server";
import { revalidatePath } from "next/cache";
import { isLocale } from "@/i18n/routing";
import { parseCompanyIds, type CompanyIds, type CompanyIdsError } from "@/lib/company-ids";
import { canEditSubscribers, canManageTeam, getMembership } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

export type CompanyState = { ok?: true; error?: CompanyIdsError | "failed"; /** saisie à remettre dans le formulaire */ typed?: CompanyIds & { legal_name?: string } } | undefined;

/** Avec un id : l'organisation abonnée. Sans : le média lui-même. Rôle vérifié ici et par la RLS. */
export async function saveCompany(_: CompanyState, fd: FormData): Promise<CompanyState> {
  const text = (k: string) => String(fd.get(k) ?? "").slice(0, 60);
  const typed = { legal_name: String(fd.get("legal_name") ?? "").slice(0, 120), siren: text("siren"), vat_number: text("vat_number") };
  const legal = String(fd.get("legal_name") ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  const locale = fd.get("locale");
  const m = await getMembership();
  const org = fd.has("id");
  const id = uuidSchema.safeParse(fd.get("id"));
  if (!isLocale(locale) || !m || (org ? !canEditSubscribers(m.role) || !id.success : !canManageTeam(m.role))) return { error: "failed", typed };
  const v = parseCompanyIds(typed.siren, typed.vat_number, org ? "siret" : "siren");
  if ("error" in v) return { error: v.error, typed };
  const values = { siren: v.ok.siren || null, vat_number: v.ok.vat_number || null };
  const supabase = await createClient();
  const { data, error } = org
    ? await supabase.from("subscribers").update(values).eq("id", id.data!).eq("tenant_id", m.tenant.id).eq("kind", "organization").select("id")
    : await supabase.from("tenants").update({ ...values, legal_name: legal || null }).eq("id", m.tenant.id).select("id");
  if (error || !data?.length) return { error: "failed", typed };
  await supabase.rpc("log_action", { tid: m.tenant.id, act: org ? "organization.company" : "tenant.company", tgt: org ? id.data! : null });
  revalidatePath(`/${locale}/app/${org ? "subscribers" : "account"}`, "layout");
  return { ok: true, typed: { ...v.ok, legal_name: legal } };
}
