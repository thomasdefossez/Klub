import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { InstitutionTag, Seats } from "@/components/InstitutionParts";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, requireTenant } from "@/lib/dal";
import { emailConfigured } from "@/lib/email";
import { getInstitutions } from "@/lib/institutions";
import { institutionState } from "@/lib/institutions-rules";
import { hasOption } from "@/lib/options";
import { parisDay } from "@/lib/options-rules";

/** Les licences du média, la plus proche de sa fin en premier. */
export default async function Institutions({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  if (!(await hasOption(tenant.id, "institutions"))) notFound();
  const [t, f, list] = await Promise.all([getTranslations({ locale }), getFormatter({ locale }), getInstitutions(tenant.id)]);
  const today = parisDay();
  return (
    <>
      <div className="row between">
        <div className="stack" style={{ gap: 6 }}>
          <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.institutions")}</h1>
          <p className="hint">{t("inst.lead")}</p>
        </div>
        {canEditSubscribers(role) && <Link className="btn" href={`/${locale}/app/institutions/new`}>{t("inst.add")}</Link>}
      </div>
      {!emailConfigured() && <p className="msg" style={{ margin: 0 }}>{t("paywall.emailMissing")}</p>}
      <section className="box">
        {list.length ? (
          <div className="list">
            {list.map((i) => (
              <Link key={i.id} className="li" href={`/${locale}/app/institutions/${i.id}`}>
                <span className="ship-who"><b>{i.name}</b><br /><span className="s">{i.domains.map((d) => `@${d}`).join(", ")}</span></span>
                <Seats i={i} />
                <span className="s">{t("inst.until", { date: f.dateTime(new Date(`${i.ends_on}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" }) })}</span>
                <InstitutionTag state={institutionState(i, today)} />
              </Link>
            ))}
          </div>
        ) : <p className="note" style={{ margin: 0 }}>{t("inst.none")}</p>}
      </section>
    </>
  );
}
