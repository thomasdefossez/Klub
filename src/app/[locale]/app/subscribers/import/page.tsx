import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ImportStudio } from "@/components/ImportStudio";
import { UndoImport } from "@/components/UndoImport";
import { isLocale } from "@/i18n/routing";
import { canImport, requireTenant } from "@/lib/dal";
import { env } from "@/lib/env";
import { isPeriod } from "@/lib/offers";
import { hasOption } from "@/lib/options";
import { parisDay } from "@/lib/options-rules";
import { getPricing } from "@/lib/pricing-server";
import { stripeLive } from "@/lib/server-env";
import { stancerStatus } from "@/lib/stancer";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;
const DAY = 864e5;

/** Reprendre les abonnés d'un autre outil : le fichier est lu dans le navigateur, contrôlé, puis repris. */
export default async function ImportPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  if (!canImport(role)) notFound();
  const [t, f, supabase, now] = [await getTranslations({ locale }), await getFormatter({ locale }), await createClient(), new Date()];
  const waiting = () => supabase.from("subscribers").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).not("import_id", "is", null).neq("status", "cancelled");
  const [offers, imports, active, left, soon, stripe, stancer, domain, paper, pricing] = await Promise.all([
    supabase.from("offers").select("id, kind, name, active").eq("tenant_id", tenant.id).order("created_at"),
    supabase.from("subscriber_imports").select("id, created_at, created, updated").eq("tenant_id", tenant.id).or("created.gt.0,updated.gt.0").order("created_at", { ascending: false }).limit(5),
    supabase.from("subscribers").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("status", "active"),
    waiting(),
    waiting().lt("current_period_end", new Date(now.getTime() + 30 * DAY).toISOString()),
    supabase.from("stripe_accounts").select("charges_enabled").eq("tenant_id", tenant.id).eq("livemode", stripeLive()).maybeSingle(),
    stancerStatus(tenant.id),
    supabase.from("custom_domains").select("hostname").eq("tenant_id", tenant.id).eq("verified", true).eq("dns_ok", true).maybeSingle(),
    hasOption(tenant.id, "print"),
    getPricing(),
  ]);
  const failed = offers.error ?? imports.error ?? active.error;
  if (failed) throw new Error(`import page: ${failed.code}`);
  const host = (domain.data as { hostname: string } | null)?.hostname;
  const account = host ? `https://${host}/${locale}/account` : `${env().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")}/${locale}/s/${tenant.slug}/account`;
  const list = (offers.data ?? []).filter((o) => isPeriod(o.kind)).map((o) => ({ id: o.id as string, kind: o.kind as string, label: (o.name as string | null) ?? t(`offer.${o.kind}`) }));
  const past = imports.data ?? [];
  return (
    <>
      <div><Link className="ghost" href={`/${locale}/app/subscribers`}>{t("subs.all")}</Link></div>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("import.open")}</h1>
        <p className="hint">{t("import.lead")}</p>
      </div>
      <div className="cols">
        <div className="main">
          <ImportStudio offers={list} paper={paper} today={parisDay(now)} active={active.count ?? 0} pricing={pricing} account={account} brand={tenant.name} again={past.length > 0} later={!!stancer?.ready} />
        </div>
        <div className="side">
          {!!left.count && (
            <section className="box">
              <h2>{t("import.left.title")}</h2>
              <p>{t("import.left.body", { n: left.count })}</p>
              {!!soon.count && <p><b>{t("import.left.soon", { n: soon.count })}</b></p>}
            </section>
          )}
          <section className="box">
            <h2>{t("import.moves.title")}</h2>
            <ul className="steps">{(["who", "plan", "end", ...(paper ? ["address" as const] : [])] as const).map((k) => <li key={k}>{t(`import.moves.${k}`)}</li>)}</ul>
            <h2>{t("import.redo.title")}</h2>
            <ul className="steps">{([stancer?.ready ? "later" : "card", "login"] as const).map((k) => <li key={k}>{t(`import.redo.${k}`)}</li>)}</ul>
            <p className="note">{t("import.lost")}</p>
            {!stripe.data?.charges_enabled && !stancer?.ready && <p className="msg">{t("import.noStripe")} <Link href={`/${locale}/onboarding`}>{t("import.connect")}</Link></p>}
          </section>
          {past.length > 0 && (
            <section className="box">
              <h2>{t("import.past.title")}</h2>
              {past.map((i) => (
                <div key={i.id} className="stack" style={{ gap: 6 }}>
                  <b>{f.dateTime(new Date(i.created_at), { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris" })}</b>
                  <span className="s">{t("import.past.line", { created: i.created, updated: i.updated })}</span>
                  {i.created > 0 && now.getTime() - Date.parse(i.created_at) < 7 * DAY && <UndoImport id={i.id} />}
                </div>
              ))}
            </section>
          )}
        </div>
      </div>
    </>
  );
}
