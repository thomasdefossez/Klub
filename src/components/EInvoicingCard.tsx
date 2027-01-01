import { getTranslations } from "next-intl/server";
import { IbanForm, LinkSuperPdp, PrefixForm, UnlinkSuperPdp } from "@/components/EInvoiceForms";
import type { Locale } from "@/i18n/routing";
import { parisDay } from "@/lib/options-rules";
import { createClient } from "@/lib/supabase/server";
import { superpdpOpen } from "@/lib/superpdp";

const RESULTS = ["ok", "pending", "mismatch", "error", "cancelled"] as const;

/** « Mon compte » : le compte Super PDP du média. Invisible tant que la fonction n'est pas ouverte. */
export async function EInvoicingCard({ tenantId, owner, locale, result }: { tenantId: string; owner: boolean; locale: Locale; result?: string | string[] }) {
  if (!(await superpdpOpen())) return null;
  const supabase = await createClient();
  const [t, { data: c }, { data: tenant }, { data: real }] = await Promise.all([
    getTranslations({ locale, namespace: "einv" }),
    supabase.from("superpdp_connections").select("sandbox, company_name, company_number, broken").eq("tenant_id", tenantId).maybeSingle(),
    supabase.from("tenants").select("einvoice_iban, einvoice_prefix").eq("id", tenantId).maybeSingle(),
    supabase.from("einvoices").select("id").eq("tenant_id", tenantId).eq("sandbox", false).limit(1),
  ]);
  const r = RESULTS.find((x) => x === result);
  return (
    <section className="box" id="einvoicing">
      <div className="row between">
        <h2>{t("title")}</h2>
        {c && <span className={`tag ${c.broken ? "failed" : "active"}`}>{t(c.broken ? "broken" : "on")}</span>}
      </div>
      <p className="hint" style={{ margin: 0 }}>{t("lead")}</p>
      {r && <p className={`msg ${r === "ok" || r === "pending" ? "" : "err"}`} role="status" style={{ margin: 0 }}>{t(`result.${r}`)}</p>}
      {c && <p style={{ margin: 0 }}><b>{c.company_name}</b> · {c.company_number}{c.sandbox && <> <span className="tag pending">{t("sandbox")}</span></>}</p>}
      {c?.sandbox && <p className="hint" style={{ margin: 0 }}>{t("sandboxHelp")}</p>}
      {c?.broken && <p className="msg err" style={{ margin: 0 }}>{t("err.link")}</p>}
      {/* Carte affichée au propriétaire et aux admins seulement (Mon compte) : eux seuls fixent l'IBAN et le préfixe */}
      {c && !c.broken && <IbanForm iban={(tenant?.einvoice_iban as string | null) ?? ""} />}
      {c && !c.broken && tenant && (real?.length
        ? <p style={{ margin: 0 }}><span className="s">{t("prefix")}</span><br /><b>{tenant.einvoice_prefix as string}</b><br /><span className="hint">{t("prefixErr.locked")}</span></p>
        : <PrefixForm prefix={tenant.einvoice_prefix as string} year={parisDay().slice(0, 4)} />)}
      {!owner ? <p className="note">{t("ownerOnly")}</p> : <div className="row">{(!c || c.broken) && <LinkSuperPdp />}{c && <UnlinkSuperPdp />}</div>}
    </section>
  );
}
