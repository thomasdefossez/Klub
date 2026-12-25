import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { InstitutionForm } from "@/components/InstitutionForms";
import { WhoReads } from "@/components/InstitutionParts";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, requireTenant } from "@/lib/dal";
import { hasOption } from "@/lib/options";
import { parisDay } from "@/lib/options-rules";

export default async function NewInstitution({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  if (!canEditSubscribers(role) || !(await hasOption(tenant.id, "institutions"))) notFound();
  const t = await getTranslations({ locale, namespace: "inst" });
  // Un an par défaut : la durée habituelle d'une licence
  const end = new Date(`${parisDay()}T12:00:00Z`);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  return (
    <>
      <div><Link className="ghost" href={`/${locale}/app/institutions`}>{t("all")}</Link></div>
      <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("new")}</h1>
      <div className="duo">
        <section className="box"><InstitutionForm initial={{ name: "", domains: "", seats: "", ends_on: end.toISOString().slice(0, 10) }} /></section>
        <WhoReads />
      </div>
    </>
  );
}
