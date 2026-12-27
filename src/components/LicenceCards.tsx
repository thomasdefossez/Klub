import { getFormatter, getTranslations } from "next-intl/server";
import { ExtendButton, OrganizationForm } from "@/components/InstitutionForms";
import { InstitutionTag, Seats } from "@/components/InstitutionParts";
import type { Locale } from "@/i18n/routing";
import { daysLeft, institutionState, RENEW_DAYS, type Institution } from "@/lib/institutions-rules";
import { hasOption } from "@/lib/options";
import { createClient } from "@/lib/supabase/server";

/** Formules papier du média, si l'option est ouverte : une organisation peut aussi recevoir le journal. */
export async function paperOffers(tenantId: string, locale: Locale) {
  if (!(await hasOption(tenantId, "print"))) return [];
  const [t, supabase] = await Promise.all([getTranslations({ locale, namespace: "offer" }), createClient()]);
  const { data } = await supabase.from("offers").select("id, kind, name").eq("tenant_id", tenantId).eq("active", true).eq("print", true);
  return (data ?? []).map((o) => ({ id: o.id as string, label: o.name ?? t(o.kind) }));
}

type Org = { id: string; org_name: string; email: string; first_name: string | null; last_name: string | null; offer_id: string | null };

/** Fiche d'une organisation : l'accès ouvert à ses membres, et des chiffres sur ses lecteurs, jamais leurs noms. */
export async function LicenceCards({ org, i, today, tenantId, locale, edit }: { org: Org; i: Institution; today: string; tenantId: string; locale: Locale; edit: boolean }) {
  const [t, f, papers] = await Promise.all([getTranslations({ locale, namespace: "inst" }), getFormatter({ locale }), paperOffers(tenantId, locale)]);
  const state = institutionState(i, today);
  const v = {
    name: org.org_name, first_name: org.first_name ?? "", last_name: org.last_name ?? "", email: org.email, domains: i.domains.join(", "),
    seats: i.seats === null ? "" : String(i.seats), ends_on: i.ends_on, offer: org.offer_id ?? "",
  };
  return (
    <div className="duo">
      <section className="box">
        <div className="row between"><h2>{t("licence")}</h2>{state !== "active" && <InstitutionTag state={state} />}</div>
        <div className="facts">
          <div className="fact"><span className="s">{t("emails")}</span><b style={{ overflowWrap: "anywhere" }}>{i.domains.map((d) => `@${d}`).join(", ")}</b></div>
          <div className="fact"><span className="s">{t("seats")}</span><b>{i.seats === null ? t("unlimited") : f.number(i.seats)}</b></div>
          <div className="fact"><span className="s">{t("end")}</span><b>{f.dateTime(new Date(`${i.ends_on}T12:00:00Z`), { dateStyle: "long", timeZone: "UTC" })}</b></div>
        </div>
        {edit && daysLeft(i.ends_on, today) <= RENEW_DAYS && <ExtendButton id={org.id} />}
        {edit && (
          <details>
            <summary>{t("edit")}</summary>
            <div style={{ marginTop: 14 }}><OrganizationForm key={JSON.stringify(v)} id={org.id} initial={v} papers={papers} /></div>
          </details>
        )}
      </section>
      <section className="box">
        <h2>{t("itsReaders")}</h2>
        <Seats i={i} />
        <p style={{ margin: 0 }}>{t("reads", { n: i.reads_30 })}</p>
        <p className="hint">{t("privacy")}</p>
      </section>
    </div>
  );
}
