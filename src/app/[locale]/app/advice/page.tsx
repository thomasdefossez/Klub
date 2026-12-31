import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import type { AdviceKind } from "@/lib/advice-rules";
import { canEditSubscribers, canManageTeam, requireTenant } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { initials } from "@/lib/initials";
import { subscriberName } from "@/lib/subscriber-name";
import { CopyLink } from "@/components/CopyLink";

type Person = { id: string; email: string; first_name: string | null; last_name: string | null; org_name: string | null; status: string; cancel_at_period_end: boolean; anonymized_at: string | null; payment_reminders: { status: string }[] };
const CHUNK = 100; // la liste de numéros voyage dans l'adresse de la requête
const SHOWN = 50;

/** Le dernier conseil du lundi, avec les abonnés concernés. Ceux dont le cas est réglé depuis l'e-mail ne sont plus dans la liste. */
export default async function AdvicePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  const [t, f, supabase] = await Promise.all([getTranslations({ locale }), getFormatter({ locale }), createClient()]);
  const { data, error } = await supabase.from("weekly_advice").select("week, kind, amount_cents, subscriber_ids").eq("tenant_id", tenant.id).order("week", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`advice: ${error.code}`);
  const a = data as { week: string; kind: AdviceKind; amount_cents: number; subscriber_ids: string[] } | null;
  const h1 = <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("advice.card.title")}</h1>;
  if (!a) return <>{h1}<section className="box"><p>{t("advice.none")}</p></section></>;

  const unpaid = a.kind === "unpaid" || a.kind === "reminders";
  const ids = a.subscriber_ids;
  const parts = await Promise.all(Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, i) =>
    supabase.from("subscribers").select("id, email, first_name, last_name, org_name, status, cancel_at_period_end, anonymized_at, payment_reminders(status)").eq("tenant_id", tenant.id).in("id", ids.slice(i * CHUNK, (i + 1) * CHUNK))));
  const broken = parts.find((p) => p.error);
  if (broken?.error) throw new Error(`advice: ${broken.error.code}`);
  const people = parts.flatMap((p) => (p.data ?? []) as unknown as Person[]).filter((s) =>
    s.status === "active" && !s.anonymized_at && (unpaid ? s.payment_reminders.some((r) => r.status === "open") : s.cancel_at_period_end === (a.kind === "leaving")));
  const amount = f.number(a.amount_cents / 100, { style: "currency", currency: "EUR", minimumFractionDigits: a.amount_cents % 100 ? 2 : 0 });

  return (
    <>
      <div>{h1}<span className="s">{t("advice.week", { date: f.dateTime(new Date(`${a.week}T12:00:00Z`), { dateStyle: "long", timeZone: "UTC" }) })}</span></div>
      <div className="cols">
        <div className="side">
          <section className="box" style={{ background: "var(--cream)" }}>
            <h2>{t("advice.title", { amount })}</h2>
            <p style={{ margin: 0 }}>{t(`advice.why.${a.kind}`, { n: ids.length })}</p>
            <p style={{ margin: 0 }}><b>{t(`advice.do.${a.kind}`, { n: ids.length })}</b></p>
            {a.kind === "reminders" && <div><Link className="btn" href={`/${locale}/app/subscribers?list=failed`}>{t("advice.openReminders")}</Link></div>}
            <span className="note">{t(unpaid ? "advice.how.due" : "advice.how.next")}</span>
          </section>
          {canManageTeam(role) && <div><Link className="ghost" href={`/${locale}/app/account#advice`}>{t("advice.settings")}</Link></div>}
        </div>
        <div className="main">
          <section className="box">
            <div className="row between">
              <h2>{t("advice.people", { n: people.length })}</h2>
              {people.length > 0 && a.kind !== "reminders" && canEditSubscribers(role) && <CopyLink url={people.map((s) => s.email).join(", ")} label={t("advice.copy")} done={t("advice.copied")} />}
            </div>
            {people.length ? (
              <div className="list">
                {people.slice(0, SHOWN).map((s) => {
                  const name = subscriberName(s, t("subs.anon.name"));
                  return (
                    <Link key={s.id} className="li" href={`/${locale}/app/subscribers/${s.id}`}>
                      <span className="av">{initials(name)}</span>
                      <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}><b>{name}</b>{name !== s.email && <><br /><span className="s">{s.email}</span></>}</span>
                      <span aria-hidden="true">→</span>
                    </Link>
                  );
                })}
              </div>
            ) : <p className="note">{t("advice.settled")}</p>}
            {people.length > SHOWN && <p className="note">{t("advice.more", { n: people.length - SHOWN })}</p>}
          </section>
        </div>
      </div>
    </>
  );
}
