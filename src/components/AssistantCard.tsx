import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { aiConfigured } from "@/lib/brand-ai";
import { canEditOffers, type Role } from "@/lib/dal";
import { emailConfigured } from "@/lib/email";
import { createClient } from "@/lib/supabase/server";
import { AssistantForm } from "@/components/AssistantForm";

// « Mon compte » : réglages de l'assistant IA. Affichée seulement si le média a pris l'option.
export async function AssistantCard({ tenantId, role, locale }: { tenantId: string; role: Role; locale: Locale }) {
  const supabase = await createClient();
  const { data: open } = await supabase.rpc("has_option", { p_tenant: tenantId, p_option: "assistant" });
  if (open !== true) return null;
  const t = await getTranslations({ locale, namespace: "assistSet" });
  const [{ data: month }, tenantQ, setQ] = await Promise.all([
    supabase.rpc("assistant_month"),
    supabase.from("tenants").select("assistant_quota").eq("id", tenantId).maybeSingle(),
    supabase.from("assistant_settings").select("enabled, support_email, knowledge").eq("tenant_id", tenantId).maybeSingle(),
  ]);
  const { data: usage } = await supabase.from("assistant_usage").select("conversations").eq("tenant_id", tenantId).eq("month", month as string).maybeSingle();
  const s = (setQ.data as { enabled: boolean; support_email: string | null; knowledge: string | null } | null) ?? { enabled: false, support_email: null, knowledge: null };
  const used = (usage as { conversations: number } | null)?.conversations ?? 0;
  const quota = (tenantQ.data as { assistant_quota: number } | null)?.assistant_quota ?? 0;
  return (
    <section className="box" id="assistant">
      <div className="row between">
        <h2>{t("title")}</h2>
        <span className={`tag ${s.enabled ? "active" : ""}`}>{t(s.enabled ? "on" : "off")}</span>
      </div>
      <p className="hint">{t("how")}</p>
      <span className="s">{t("usage", { used, quota })}</span>
      {used >= quota && <p className="msg err">{t("full")}</p>}
      {!(aiConfigured() && emailConfigured()) && <p className="msg err">{t("notReady")}</p>}
      {canEditOffers(role) ? <AssistantForm initial={s} /> : <p className="note">{t("readonly")}</p>}
    </section>
  );
}
