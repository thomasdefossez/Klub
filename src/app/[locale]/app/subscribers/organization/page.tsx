import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { OrganizationForm } from "@/components/InstitutionForms";
import { WhoReads } from "@/components/InstitutionParts";
import { paperOffers } from "@/components/LicenceCards";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, requireTenant } from "@/lib/dal";
import { emailConfigured } from "@/lib/email";
import { hasOption } from "@/lib/options";
import { parisDay } from "@/lib/options-rules";

/** Nouvel abonné de type « organisation » (option « institutions »). */
export default async function NewOrganization({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  if (!canEditSubscribers(role) || !(await hasOption(tenant.id, "institutions"))) notFound();
  const [t, papers] = await Promise.all([getTranslations({ locale }), paperOffers(tenant.id, locale)]);
  // Un an par défaut : la durée habituelle d'une licence
  const end = new Date(`${parisDay()}T12:00:00Z`);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  return (
    <>
      <div><Link className="ghost" href={`/${locale}/app/subscribers`}>{t("subs.all")}</Link></div>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("inst.add")}</h1>
        <p className="hint">{t("inst.lead")}</p>
      </div>
      {!emailConfigured() && <p className="msg" style={{ margin: 0 }}>{t("paywall.emailMissing")}</p>}
      <div className="cols">
        <div className="main"><section className="box"><OrganizationForm initial={{ name: "", first_name: "", last_name: "", email: "", domains: "", seats: "", ends_on: end.toISOString().slice(0, 10), offer: "" }} papers={papers} /></section></div>
        <div className="side"><WhoReads /></div>
      </div>
    </>
  );
}
