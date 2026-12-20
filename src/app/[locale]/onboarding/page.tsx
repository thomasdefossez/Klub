import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { getMembership, requireUser } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { BrandForm } from "@/components/BrandForm";
import { OffersForm } from "@/components/OffersForm";
import { LangSwitch } from "@/components/LangSwitch";
import { Logo } from "@/components/Logo";

const TOTAL = 3;

export default async function Onboarding({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireUser(locale);
  const t = await getTranslations({ locale });
  const m = await getMembership();
  const step = !m ? 1 : Math.min(m.tenant.onboarding_step, TOTAL);
  let body: React.ReactNode;
  if (step === 1) {
    body = (<><h1>{t("onb.brandTitle")}</h1><BrandForm /></>);
  } else if (step === 2) {
    const supabase = await createClient();
    const { data } = await supabase.from("offers").select("kind, price_cents, active").eq("tenant_id", m!.tenant.id);
    body = (<><h1>{t("onb.offersTitle")}</h1><p className="lead">{t("onb.offersLead")}</p><OffersForm offers={data ?? []} submitLabel={t("onb.next")} /></>);
  } else {
    body = (<><h1>{t("onb.payTitle")}</h1><p className="lead">{t("onb.payLead")}</p><div><Link className="btn" href={`/${locale}/app`}>{t("onb.toDashboard")}</Link></div></>);
  }
  return (
    <div className="wrap">
      <header className="top"><Logo href={`/${locale}/app`} /><LangSwitch /></header>
      <main className="stack" style={{ marginTop: 32 }}>
        <span className="kick">{t("onb.step", { n: step, total: TOTAL })}</span>
        {body}
      </main>
    </div>
  );
}
