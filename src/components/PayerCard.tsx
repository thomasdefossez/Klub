import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CompanyForm } from "@/components/CompanyForm";
import { PayerForm, PaysAlone, PickPayer } from "@/components/PayerForms";
import type { CompanyIds } from "@/lib/company-ids";
import { subscriberName } from "@/lib/subscriber-name";
import { createClient } from "@/lib/supabase/server";

const SHOWN = 10; // autres abonnés du même payeur
type Payer = { id: string; name: string; email: string; contact: string | null; address: string | null; siren: string | null; vat_number: string | null };

/** Qui est facturé : l'abonné lui-même, ou une autre entité. Réservé à ceux qui gèrent les abonnés. */
export async function PayerCard({ subscriberId, tenantId, payerId, name, org, locale }: { subscriberId: string; tenantId: string; payerId: string | null; name: string; /** numéros de l'organisation ; null pour une personne */ org: CompanyIds | null; locale: string }) {
  const t = await getTranslations({ locale });
  const supabase = await createClient();
  if (!payerId) {
    const [{ data }, { data: linked }] = await Promise.all([
      supabase.from("payers").select("id, name").eq("tenant_id", tenantId).order("name").limit(500),
      org ? Promise.resolve({ data: null }) : supabase.from("superpdp_connections").select("tenant_id").eq("tenant_id", tenantId).maybeSingle(),
    ]);
    return (
      <section className="box">
        <h2>{t("payer.title")}</h2>
        <p style={{ margin: 0 }}>{t("payer.self", { name })}</p>
        {linked && <p className="hint" style={{ margin: 0 }}>{t("einv.needsPayer")}</p>}
        {org && <><p className="hint" style={{ margin: 0 }}>{t("company.orgHelp")}</p><CompanyForm id={subscriberId} initial={org} /></>}
        <details>
          <summary>{t("payer.other")}</summary>
          <div className="stack" style={{ marginTop: 14 }}>
            {!!data?.length && <><PickPayer id={subscriberId} payers={data} /><h3>{t("payer.new")}</h3></>}
            <PayerForm id={subscriberId} />
          </div>
        </details>
      </section>
    );
  }
  const [{ data, error }, { data: others, count }] = await Promise.all([
    supabase.from("payers").select("id, name, email, contact, address, siren, vat_number").eq("id", payerId).eq("tenant_id", tenantId).maybeSingle(),
    supabase.from("subscribers").select("id, email, first_name, last_name, org_name, anonymized_at", { count: "exact" }).eq("tenant_id", tenantId).eq("payer_id", payerId).neq("id", subscriberId).order("started_at").limit(SHOWN),
  ]);
  if (error || !data) throw new Error(`payer: ${error?.code ?? "missing"}`);
  const p = data as Payer;
  const more = count ?? 0;
  const v = { name: p.name, email: p.email, contact: p.contact ?? "", address: p.address ?? "", siren: p.siren ?? "", vat_number: p.vat_number ?? "" };
  return (
    <section className="box">
      <div><h2>{t("payer.title")}</h2><p className="hint">{t("payer.lead", { name })}</p></div>
      <p style={{ margin: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" }}><b>{p.name}</b>{"\n"}{[p.contact, p.email, p.address, p.siren && `${t(p.siren.length === 14 ? "company.siretShort" : "company.siren")} ${p.siren}`, p.vat_number && `${t("company.vat")} ${p.vat_number}`].filter(Boolean).join("\n")}</p>
      {more > 0 && <p style={{ margin: 0 }}>{t("payer.also")} : {others!.map((o, i) => <span key={o.id}>{i > 0 && ", "}<Link href={`/${locale}/app/subscribers/${o.id}`}>{subscriberName(o, t("subs.anon.name"))}</Link></span>)}{more > SHOWN && "…"}</p>}
      <details>
        <summary>{t("payer.edit")}</summary>
        <div className="stack" style={{ marginTop: 14 }}>
          {more > 0 && <p className="hint">{t("payer.editShared", { n: more })}</p>}
          <PayerForm key={JSON.stringify(v)} id={subscriberId} payer={p.id} initial={v} />
        </div>
      </details>
      <PaysAlone id={subscriberId} label={t("payer.back")} />
    </section>
  );
}
