import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { SitePage } from "@/components/SitePage";
import { ChurnTool, FeesTool, PlanChangeTool, RevenueTool, RobotsTool } from "@/components/Tools";

export default async function Tools({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = await getTranslations({ locale, namespace: "tools" });
  const hook = await getTranslations({ locale, namespace: "hook" });
  return (
    <SitePage locale={locale} title={t("title")} lead={t("lead")}>
      <nav className="row" aria-label="Goodies & Tools">
        {(["churn", "fees", "change", "revenue", "robots"] as const).map((k) => <a key={k} className="chip" href={`#${k}`}>{t(`${k}.name`)}</a>)}
      </nav>
      <div className="tools">
        <ChurnTool />
        <FeesTool />
        <PlanChangeTool />
        <RevenueTool />
        <RobotsTool />
      </div>
      <section className="tools-end">
        <h2>{t("endTitle")}</h2>
        <Link className="btn" href={`/${locale}/signup`}>{hook("cta")}</Link>
      </section>
    </SitePage>
  );
}
