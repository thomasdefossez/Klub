import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { intlLocale, isLocale } from "@/i18n/routing";
import { setOfferActive } from "@/lib/actions/offers";
import { canEditOffers, requireTenant } from "@/lib/dal";
import { DONATION_COLUMNS, DONATION_DEFAULT, type DonationSettings } from "@/lib/donation-rules";
import { euros, OFFER_COLUMNS, PER, PERIODS, type Offer } from "@/lib/offers";
import { hasOption } from "@/lib/options";
import { subscribeUrl } from "@/lib/paywall-config";
import { stripeLive } from "@/lib/server-env";
import { createClient } from "@/lib/supabase/server";
import { CopyLink } from "@/components/CopyLink";
import { Submit } from "@/components/Submit";
import { RetentionCard } from "@/components/RetentionCard";
import { VatForm } from "@/components/VatFields";

export default async function Offers({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ done?: string; paper?: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { done, paper } = await searchParams;
  const { tenant, role } = await requireTenant(locale);
  const t = await getTranslations({ locale });
  const supabase = await createClient();
  const [{ data }, { data: tax }, print, delivery, { data: gift }, { data: acc }] = await Promise.all([
    supabase.from("offers").select(OFFER_COLUMNS).eq("tenant_id", tenant.id).in("kind", PERIODS).order("active", { ascending: false }).order("created_at").order("kind"),
    supabase.from("tenants").select("vat_bps").eq("id", tenant.id).maybeSingle(),
    hasOption(tenant.id, "print"),
    hasOption(tenant.id, "delivery"),
    supabase.from("donation_settings").select(DONATION_COLUMNS).eq("tenant_id", tenant.id).maybeSingle(),
    supabase.from("stripe_accounts").select("charges_enabled").eq("tenant_id", tenant.id).eq("livemode", stripeLive()).maybeSingle(),
  ]);
  const offers = (data ?? []) as Offer[];
  const edit = canEditOffers(role);
  const page = `/${locale}/app/offers`;
  const don = (gift as DonationSettings | null) ?? DONATION_DEFAULT;
  const donTag = !don.enabled ? "off" : (acc as { charges_enabled: boolean } | null)?.charges_enabled ? "on" : "wait";
  const base = donTag === "on" || offers.some((o) => o.active && o.link_only) ? await subscribeUrl({ tenantId: tenant.id, name: tenant.name, slug: tenant.slug }, locale) : "";
  const money = (c: number) => euros(intlLocale[locale], c);
  const priceLine = (o: Offer) => {
    const normal = `${money(o.price_cents)} ${t(PER[o.kind])}`;
    return o.intro_price_cents !== null && o.intro_periods
      ? `${money(o.intro_price_cents)} ${t(`pub.introFor.${o.kind}`, { n: o.intro_periods })}, ${t("pub.then", { price: normal })}`
      : normal;
  };
  return (
    <>
      <div className="row between">
        <div className="stack" style={{ gap: 6 }}>
          <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.offers")}</h1>
          <p className="lead">{t("offers.lead")}</p>
        </div>
        {edit && <Link className="btn" href={`${page}/new`}>{t("offers.create")}</Link>}
      </div>
      {done && <p className="msg" role="status" style={{ margin: 0 }}>{t("offers.done")}</p>}
      {paper && edit && <p className="msg" style={{ margin: 0 }}>{t("offers.paper")}</p>}
      {!offers.some((o) => o.active && !o.link_only) && <p className="msg" style={{ margin: 0 }}>{t("offers.none")}</p>}
      <div className="cols">
        <div className="main">
          {offers.map((o) => {
            const name = o.name ?? t(`offer.${o.kind}`);
            const tag = !o.active ? "off" : o.link_only ? "link" : "on";
            return (
              <section className={`offer-row ${tag}`} key={o.id} aria-label={name}>
                <div>
                  <div className="row"><h2>{name}</h2><span className={`tag ${tag === "on" ? "active" : tag === "link" ? "pending" : ""}`}>{t(`offers.tag.${tag}`)}</span>{print && o.print && <span className="tag">{t("offer.print")}</span>}{print && o.print && delivery && o.print_by !== "auto" && <span className="tag">{t(`offers.by.${o.print_by}`)}</span>}</div>
                  <p>{priceLine(o)}</p>
                  {!o.active && <p className="s">{t("offers.offHelp")}</p>}
                </div>
                <div className="row">
                  {o.active && o.link_only && <CopyLink url={`${base}?offer=${o.id}`} label={t("offers.copyLink")} done={t("offers.copied")} />}
                  {edit && (
                    <>
                      <Link className="ghost" href={`${page}/${o.id}`} aria-label={`${t("offers.edit")}, ${name}`}>{t("offers.edit")}</Link>
                      <Link className="ghost" href={`${page}/new?from=${o.id}`} aria-label={`${t("offers.copy")}, ${name}`}>{t("offers.copy")}</Link>
                      <form action={setOfferActive}>
                        <input type="hidden" name="locale" value={locale} />
                        <input type="hidden" name="id" value={o.id} />
                        <input type="hidden" name="active" value={o.active ? "0" : "1"} />
                        <Submit className="ghost">{t(o.active ? "offers.withdraw" : "offers.restore")}</Submit>
                      </form>
                    </>
                  )}
                </div>
              </section>
            );
          })}
          {/* Le don se règle comme une offre, mais n'est ni un abonnement ni un prix : sa ligne ferme la liste */}
          <section className={`offer-row ${donTag === "off" ? "off" : ""}`} aria-label={t("donate.row")}>
            <div>
              <div className="row"><h2>{t("donate.row")}</h2><span className={`tag ${donTag === "on" ? "active" : donTag === "wait" ? "pending" : ""}`}>{t(`donate.tag.${donTag}`)}</span></div>
              <p>{don.enabled ? t("donate.rowPrice", { a: money(don.amounts[0]), b: money(don.amounts[1]), c: money(don.amounts[2]) }) : t("donate.rowOff")}</p>
              {donTag === "wait" && <p className="s">{t("donate.needStripe")}</p>}
            </div>
            <div className="row">
              {donTag === "on" && <CopyLink url={`${base}#don`} label={t("offers.copyLink")} done={t("offers.copied")} />}
              <Link className="ghost" href={`${page}/donation`} aria-label={`${t(!edit ? "donate.see" : don.enabled ? "offers.edit" : "donate.setup")}, ${t("donate.row")}`}>{t(!edit ? "donate.see" : don.enabled ? "offers.edit" : "donate.setup")}</Link>
            </div>
          </section>
        </div>
        <div className="side">
          <VatForm vat={tax?.vat_bps ?? null} canEdit={edit} />
          <RetentionCard tenantId={tenant.id} offers={offers} canEdit={edit} locale={locale} />
        </div>
      </div>
    </>
  );
}
