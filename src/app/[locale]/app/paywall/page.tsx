import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale, intlLocale } from "@/i18n/routing";
import { canEditOffers, canEditSubscribers, requireTenant } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { newSiteKey } from "@/lib/paywall";
import { paywallSettings, subscribeUrl } from "@/lib/paywall-config";
import { installCode } from "@/lib/install";
import { installSeen } from "@/lib/install-seen";
import { emailIssues } from "@/lib/email";
import { InstallWizard } from "@/components/InstallWizard";
import { PaywallStudio } from "@/components/PaywallStudio";
import { NewsletterCard } from "@/components/NewsletterCard";
import { giftStats } from "@/lib/gifts";
import { newsletterCount } from "@/lib/newsletter";

type KeyRow = { site_key: string; secret_hint: string | null; secret_created_at: string | null };

async function keys(tenantId: string): Promise<KeyRow> {
  const supabase = await createClient();
  const { data } = await supabase.from("paywall_keys").select("site_key, secret_hint, secret_created_at").eq("tenant_id", tenantId).maybeSingle();
  if (data) return data as KeyRow;
  // Première visite : la clé publique est créée par le serveur (elle n'ouvre aucun droit à elle seule).
  const row = { tenant_id: tenantId, site_key: newSiteKey() };
  await adminClient().from("paywall_keys").upsert(row as never, { onConflict: "tenant_id", ignoreDuplicates: true });
  const { data: again } = await supabase.from("paywall_keys").select("site_key, secret_hint, secret_created_at").eq("tenant_id", tenantId).maybeSingle();
  return (again as KeyRow) ?? { site_key: row.site_key, secret_hint: null, secret_created_at: null };
}

export default async function PaywallPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  const t = await getTranslations({ locale });
  const [{ k, seen }, settings, signups, gifts, subscribe] = await Promise.all([
    keys(tenant.id).then(async (k) => ({ k, seen: await installSeen(tenant.id, k.secret_created_at) })),
    paywallSettings(tenant.id),
    canEditSubscribers(role) ? newsletterCount(tenant.id) : 0,
    giftStats(tenant.id),
    subscribeUrl({ tenantId: tenant.id, name: tenant.name, slug: tenant.slug }, locale),
  ]);
  const issues = emailIssues();
  const base = env().NEXT_PUBLIC_SITE_URL;
  const accountUrl = `${subscribe}/account`;
  const code = installCode({ base, siteKey: k.site_key, locale, accountUrl, accountLabel: t("reader.link") });
  const date = k.secret_created_at ? new Intl.DateTimeFormat(intlLocale[locale], { dateStyle: "long" }).format(new Date(k.secret_created_at)) : "";

  return (
    <>
      <div className="row between">
        <div className="stack" style={{ gap: 6 }}>
          <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.paywall")}</h1>
          <p className="lead">{t("paywall.title")}</p>
        </div>
        <Link className="ghost" href={`/${locale}/reader`}>{t("walk.open")}</Link>
      </div>
      {issues.length > 0 && (
        <div className="msg">
          <p style={{ margin: 0 }}>{t("paywall.emailMissing")}</p>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontWeight: 400 }}>
            {issues.map((i) => <li key={i}>{t(`paywall.issue.${i}`)}</li>)}
          </ul>
        </div>
      )}

      <PaywallStudio
        initial={settings}
        defaults={{ headline: t("pw.headline"), message: t("pw.sub", { brand: tenant.name }), button: t("pw.subscribe"), nl_headline: t("pw.nlHeadline") }}
        canEdit={canEditOffers(role)}
        gifts={gifts}
      />
      {canEditSubscribers(role) && (settings.mode === "newsletter" || settings.gift_per_month > 0 || signups > 0 || !!gifts?.readers) && <NewsletterCard count={signups} forget={signups > 0 || !!gifts?.readers} />}

      <InstallWizard siteKey={k.site_key} code={code} initial={seen} secret={k.secret_hint ? { date, hint: k.secret_hint } : null} canEdit={canEditOffers(role)} />
    </>
  );
}
