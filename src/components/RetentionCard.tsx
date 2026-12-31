import { getTranslations } from "next-intl/server";
import { intlLocale, type Locale } from "@/i18n/routing";
import { euros, PER, type Offer } from "@/lib/offers";
import { paypalStatus } from "@/lib/paypal";
import { REASONS, RETENTION_COLUMNS, RETENTION_DEFAULT, type RetentionSettings } from "@/lib/retention-rules";
import { createClient } from "@/lib/supabase/server";
import { RetentionForm } from "@/components/RetentionForm";

// « Quand un abonné résilie » : ce que le média propose selon la raison, et ce que ça donne depuis 90 jours.
export async function RetentionCard({ tenantId, offers, canEdit, locale }: { tenantId: string; offers: Offer[]; canEdit: boolean; locale: Locale }) {
  const t = await getTranslations({ locale });
  const supabase = await createClient();
  const [{ data, error }, { data: rows }, paypal] = await Promise.all([
    supabase.from("retention_settings").select(RETENTION_COLUMNS).eq("tenant_id", tenantId).maybeSingle(),
    supabase.rpc("retention_results", { p_tenant: tenantId }),
    paypalStatus(tenantId),
  ]);
  if (error) return null;
  const settings = (data as RetentionSettings | null) ?? RETENTION_DEFAULT;
  const results = (rows ?? []) as { reason: string | null; outcome: string; n: number }[];
  const sum = (keep: (r: (typeof results)[number]) => boolean) => results.filter(keep).reduce((x, r) => x + Number(r.n), 0);
  const left = sum((r) => r.outcome === "left"), kept = sum((r) => r.outcome !== "left");
  return (
    <section className="offer" id="retention">
      <h2 style={{ fontSize: 17 }}>{t("retention.title")}</h2>
      <p className="s" style={{ margin: 0 }}>{t("retention.lead")}</p>
      <RetentionForm
        settings={settings} canEdit={canEdit} paypal={!!paypal}
        offers={offers.filter((o) => o.active && o.price_cents > 0).map((o) => ({ id: o.id, label: `${o.name ?? t(`offer.${o.kind}`)} · ${euros(intlLocale[locale], o.price_cents)} ${t(PER[o.kind])}` }))}
      />
      {left + kept > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <b style={{ fontSize: 14 }}>{t("retention.results")}</b>
          <div className="tier"><span>{t("retention.kept")}</span><b>{kept}</b></div>
          <div className="tier"><span>{t("retention.left")}</span><b>{left}</b></div>
          {REASONS.map((r) => ({ r, n: sum((x) => x.reason === r) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).map(({ r, n }) => (
            <div className="tier" key={r}><span>{t(`retention.reason.${r}`)}</span><b>{n}</b></div>
          ))}
        </div>
      )}
    </section>
  );
}
