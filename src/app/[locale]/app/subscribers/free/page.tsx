import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { OfferAccessForm } from "@/components/FreeAccessForms";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, requireTenant } from "@/lib/dal";
import { emailConfigured } from "@/lib/email";
import { parisDay } from "@/lib/options-rules";

/** Offrir un accès : un abonné sans formule ni paiement. */
export default async function OfferAccess({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { role } = await requireTenant(locale);
  if (!canEditSubscribers(role)) notFound();
  const t = await getTranslations({ locale });
  // Un an par défaut : un accès oublié finit par se fermer
  const end = new Date(`${parisDay()}T12:00:00Z`);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  return (
    <>
      <div><Link className="ghost" href={`/${locale}/app/subscribers`}>{t("subs.all")}</Link></div>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("free.add")}</h1>
        <p className="hint">{t("free.lead")}</p>
      </div>
      {!emailConfigured() && <p className="msg" style={{ margin: 0 }}>{t("paywall.emailMissing")}</p>}
      <div className="cols">
        <div className="main"><section className="box"><OfferAccessForm until={end.toISOString().slice(0, 10)} /></section></div>
        <div className="side"><section className="box">
          <h2>{t("free.how")}</h2>
          <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 8 }}>
            {(["how1", "how2", "how3"] as const).map((k) => <li key={k}>{t(`free.${k}`)}</li>)}
          </ul>
        </section></div>
      </div>
    </>
  );
}
