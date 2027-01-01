import { getTranslations } from "next-intl/server";
import { intlLocale, type Locale } from "@/i18n/routing";
import { DONATION_COLUMNS, DONATION_DEFAULT, type DonationSettings } from "@/lib/donation-rules";
import { euros } from "@/lib/offers";
import { stripeLive } from "@/lib/server-env";
import { createClient } from "@/lib/supabase/server";
import { CopyLink } from "@/components/CopyLink";
import { DonationForm } from "@/components/DonationForm";
import { ReceiptForm } from "@/components/ReceiptForm";
import { ReceiptRegister, REGISTER_COLUMNS, REGISTER_SHOWN, type RegisterRow } from "@/components/ReceiptRegister";
import { ISSUER_COLUMNS, type Issuer, type ReceiptSettings } from "@/lib/receipt-rules";

type Totals = { month_cents: number; month_count: number; year_cents: number; year_count: number };

/** « Les dons » dans Ma page : le réglage, le reçu fiscal, le lien à partager et ce qui a été reçu. Donateurs et signature : propriétaire et admins seulement. */
export async function DonationCard({ tenantId, page, canEdit, locale }: { tenantId: string; page: string; canEdit: boolean; locale: Locale }) {
  const t = await getTranslations({ locale });
  const supabase = await createClient();
  const [{ data, error }, { data: acc }, { data: rows }, { data: issuer }, { data: receipts }, { data: declared }] = await Promise.all([
    supabase.from("donation_settings").select(`${DONATION_COLUMNS}, receipt, partner_name, partner_url`).eq("tenant_id", tenantId).maybeSingle(),
    supabase.from("stripe_accounts").select("charges_enabled").eq("tenant_id", tenantId).eq("livemode", stripeLive()).maybeSingle(),
    supabase.rpc("donation_totals", { p_tenant: tenantId }),
    supabase.from("receipt_issuers").select(ISSUER_COLUMNS).eq("tenant_id", tenantId).order("confirmed_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("donation_receipts").select(REGISTER_COLUMNS).eq("tenant_id", tenantId).order("year", { ascending: false }).order("seq", { ascending: false }).limit(REGISTER_SHOWN),
    supabase.rpc("receipt_totals", { p_tenant: tenantId }),
  ]);
  if (error) return null;
  const settings = (data as (DonationSettings & ReceiptSettings) | null) ?? { ...DONATION_DEFAULT, receipt: "none" as const, partner_name: null, partner_url: null };
  const ready = !!(acc as { charges_enabled: boolean } | null)?.charges_enabled;
  const register = (receipts ?? []) as RegisterRow[];
  const years = ((declared ?? []) as { year: number; n: number; cents: number }[]).slice(0, 3);
  const sums = ((rows ?? []) as Totals[])[0];
  const money = (c: number) => euros(intlLocale[locale], Number(c));
  return (
    <section className="stack" aria-labelledby="donate-title" id="donate" style={{ gap: 14 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h2 id="donate-title">{t("donate.title")}</h2>
        <p className="s" style={{ margin: 0 }}>{t("donate.lead")}</p>
      </div>
      {!ready && <p className="msg" style={{ margin: 0 }}>{t("donate.needStripe")}</p>}
      <div className="cols">
        <div className="main">
          <DonationForm settings={settings} canEdit={canEdit} />
          {canEdit && <ReceiptForm settings={settings} issuer={issuer as Issuer | null} />}
          {register.length > 0 && <ReceiptRegister rows={register} locale={locale} />}
        </div>
        <div className="side">
          {settings.enabled && ready && (
            <div className="box">
              <h3>{t("donate.link")}</h3>
              <p className="s">{t("donate.linkHelp")}</p>
              <div><CopyLink url={`${page}#don`} label={t("offers.copyLink")} done={t("offers.copied")} /></div>
            </div>
          )}
          <div className="box">
            <h3>{t("donate.received")}</h3>
            <div className="tier"><span>{t("donate.month", { n: Number(sums?.month_count ?? 0) })}</span><b>{money(sums?.month_cents ?? 0)}</b></div>
            <div className="tier"><span>{t("donate.year", { n: Number(sums?.year_count ?? 0) })}</span><b>{money(sums?.year_cents ?? 0)}</b></div>
            <p className="s">{t(settings.receipt === "own" || register.length ? "receipt.donors" : "donate.donors")}</p>
          </div>
          {years.length > 0 && (
            <div className="box">
              <h3>{t("receipt.declare")}</h3>
              {years.map((y) => <div className="tier" key={y.year}><span>{t("receipt.declareYear", { year: String(y.year), n: Number(y.n) })}</span><b>{money(y.cents)}</b></div>)}
              <p className="s">{t("receipt.declareHelp")}</p>
            </div>
          )}
          <div className="box">
            <h3>{t("donate.taxTitle")}</h3>
            <p className="s">{t("donate.tax")}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
