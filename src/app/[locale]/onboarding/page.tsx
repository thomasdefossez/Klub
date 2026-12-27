import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { getMembership, requireUser } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { BrandForm } from "@/components/BrandForm";
import { FirstOffers } from "@/components/FirstOffers";
import { LangSwitch } from "@/components/LangSwitch";
import { Logo } from "@/components/Logo";
import { StripeConnect } from "@/components/StripeConnect";
import { LinkMollie } from "@/components/MollieForms";
import { mollieOpen, mollieState, sellerOf } from "@/lib/mollie";
import { stripe, syncAccount } from "@/lib/stripe";
import { stripeConfigured, stripeLive } from "@/lib/server-env";

const TOTAL = 4;

export default async function Onboarding({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ stripe?: string; mollie?: string; pay?: string }> }) {
  const { locale } = await params;
  const { stripe: back, mollie: molBack, pay } = await searchParams;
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
    const { data: tax } = await supabase.from("tenants").select("vat_bps").eq("id", m!.tenant.id).maybeSingle();
    body = (<><h1>{t("onb.offersTitle")}</h1><p className="lead">{t("onb.offersLead")}</p><FirstOffers vat={tax?.vat_bps ?? null} /></>);
  } else {
    const supabase = await createClient();
    let { data: acc } = await supabase.from("stripe_accounts").select("account_id, details_submitted, charges_enabled").eq("tenant_id", m!.tenant.id).eq("livemode", stripeLive()).maybeSingle();
    // Retour de Stripe : l'état est relu chez Stripe, jamais déduit de l'URL.
    if (back === "return" && acc && stripeConfigured()) {
      try {
        await syncAccount(await stripe().accounts.retrieve(acc.account_id));
        ({ data: acc } = await supabase.from("stripe_accounts").select("account_id, details_submitted, charges_enabled").eq("tenant_id", m!.tenant.id).eq("livemode", stripeLive()).maybeSingle());
      } catch { /* le webhook account.updated prendra le relais */ }
    }
    const page = `/${locale}/s/${m!.tenant.slug}`;
    const [seller, mollie, choice] = await Promise.all([sellerOf(m!.tenant.id), mollieState(m!.tenant.id), mollieOpen()]);
    const viaMollie = seller.provider === "mollie" && pay !== "stripe"; // ?pay=stripe : depuis « Mon compte », pour brancher aussi Stripe
    if (viaMollie && mollie && !mollie.broken) {
      body = (<><h1>{t("stripe.doneTitle")}</h1>
        <p className="lead">{t(mollie.ready ? "stripe.doneLead" : "payset.pendingHelp")}</p>
        <p className="msg">{t("stripe.yourPage")} <Link href={page}>{page}</Link></p>
        <div><Link className="btn" href={`/${locale}/app`}>{t("onb.toDashboard")}</Link></div></>);
    } else if (acc?.details_submitted) {
      body = (<><h1>{t("stripe.doneTitle")}</h1>
        <p className="lead">{acc.charges_enabled ? t("stripe.doneLead") : t("stripe.pendingLead")}</p>
        <p className="msg">{t("stripe.yourPage")} <Link href={page}>{page}</Link></p>
        <div><Link className="btn" href={`/${locale}/app`}>{t("onb.toDashboard")}</Link></div></>);
    } else {
      body = (<><h1>{t("onb.payTitle")}</h1><p className="lead">{t(choice ? "payset.lead" : "stripe.lead")}</p>
        {m!.role === "owner" ? <StripeConnect started={!!acc} /> : <p className="msg">{t("stripe.err.ownerOnly")}</p>}
        {molBack && molBack !== "ok" && <p className="msg err" role="alert">{t(`payset.result.${molBack === "noProfile" || molBack === "other" || molBack === "cancelled" ? molBack : "error"}`)}</p>}
        {choice && m!.role === "owner" && (
          <section className="box" style={{ maxWidth: 640 }}>
            <div><b>Mollie</b><div className="s">{t("payset.mollieLine")}</div></div>
            <p>{t("payset.explain")}</p>
            <LinkMollie from="onboarding" label={t("payset.connectMollie")} main />
          </section>
        )}
        <div><Link className="ghost" href={`/${locale}/app`}>{t("stripe.later")}</Link></div></>);
    }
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
