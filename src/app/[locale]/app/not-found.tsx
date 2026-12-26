import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

export default async function AppNotFound() {
  const [locale, t] = await Promise.all([getLocale(), getTranslations()]);
  return (
    <section className="box">
      <h1 style={{ fontSize: "clamp(24px,3vw,32px)" }}>{t("common.notFound")}</h1>
      <p>{t("common.notFoundLead")}</p>
      <div><Link className="ghost" href={`/${locale}/app`}>{t("nav.dash")}</Link></div>
    </section>
  );
}
