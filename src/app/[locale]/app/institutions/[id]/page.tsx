import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { InstitutionButton, InstitutionForm } from "@/components/InstitutionForms";
import { InstitutionTag, Seats } from "@/components/InstitutionParts";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, requireTenant } from "@/lib/dal";
import { getInstitutions } from "@/lib/institutions";
import { daysLeft, institutionState, RENEW_DAYS } from "@/lib/institutions-rules";
import { hasOption } from "@/lib/options";
import { parisDay } from "@/lib/options-rules";

export default async function InstitutionPage({ params, searchParams }: { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ confirm?: string }> }) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  if (!(await hasOption(tenant.id, "institutions"))) notFound();
  const i = (await getInstitutions(tenant.id)).find((x) => x.id === id);
  if (!i) notFound();
  const [t, f, { confirm }] = await Promise.all([getTranslations({ locale, namespace: "inst" }), getFormatter({ locale }), searchParams]);
  const today = parisDay();
  return (
    <>
      <div><Link className="ghost" href={`/${locale}/app/institutions`}>{t("all")}</Link></div>
      <div className="row between">
        <h1 style={{ fontSize: "clamp(24px,3vw,34px)", overflowWrap: "anywhere" }}>{i.name}</h1>
        <InstitutionTag state={institutionState(i, today)} big />
      </div>
      <div className="duo">
        <section className="box">
          <h2>{t("itsReaders")}</h2>
          <Seats i={i} />
          <p style={{ margin: 0 }}>{t("reads", { n: i.reads_30 })}</p>
          <p className="hint">{t("privacy")}</p>
        </section>
        <section className="box">
          <h2>{t("licence")}</h2>
          <div className="facts">
            <div className="fact"><span className="s">{t("emails")}</span><b style={{ overflowWrap: "anywhere" }}>{i.domains.map((d) => `@${d}`).join(", ")}</b></div>
            <div className="fact"><span className="s">{t("seats")}</span><b>{i.seats === null ? t("unlimited") : f.number(i.seats)}</b></div>
            <div className="fact"><span className="s">{t("end")}</span><b>{f.dateTime(new Date(`${i.ends_on}T12:00:00Z`), { dateStyle: "long", timeZone: "UTC" })}</b></div>
          </div>
          {canEditSubscribers(role) && (
            <>
              <div className="row">
                {!i.cut && daysLeft(i.ends_on, today) <= RENEW_DAYS && <InstitutionButton id={i.id} action="extend" label={t("extend")} className="btn" />}
                {i.cut ? <InstitutionButton id={i.id} action="restore" label={t("restore")} className="btn" /> : <InstitutionButton id={i.id} action="cut" label={t("cut")} className="ghost danger" />}
                {i.cut && (confirm === "1" ? <InstitutionButton id={i.id} action="delete" label={t("confirmDelete")} className="ghost danger" /> : <Link className="ghost danger" href="?confirm=1">{t("delete")}</Link>)}
              </div>
              {i.cut && <p className="hint">{t("cutHelp")}</p>}
              <details>
                <summary>{t("edit")}</summary>
                <div className="stack" style={{ marginTop: 14 }}>
                  <p className="hint">{t("editHelp")}</p>
                  <InstitutionForm key={`${i.name}|${i.domains}|${i.seats}|${i.ends_on}`} id={i.id} initial={{ name: i.name, domains: i.domains.join(", "), seats: i.seats === null ? "" : String(i.seats), ends_on: i.ends_on }} />
                </div>
              </details>
            </>
          )}
        </section>
      </div>
    </>
  );
}
