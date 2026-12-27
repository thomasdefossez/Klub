import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { createClient } from "@/lib/supabase/server";

const PERIODS = [30, 90, 365] as const;
const CARDS = ["paywall_view", "article_view", "login", "checkout_start"] as const;
const FUNNEL = ["paywall_view", "offer_view", "checkout_start", "subscribed"] as const;
const TYPES = [...CARDS, "offer_view", "subscribed", "reactivated", "paused", "cancelled", "payment_paid", "payment_failed", "payment_refunded"] as const;
type Type = (typeof TYPES)[number];
type Item = { id: string; type: Type; page: string | null; source: string | null; amount_cents: number | null; at: string };
type Summary = { counts: Partial<Record<Type, number>>; pages: { page: string; n: number }[]; last_visit: string | null };
export type ActivityQuery = Record<string, string | string[] | undefined>;

const STEP = 20;
const MAX = 500;
const sinceDays = (days: number) => new Date(Date.now() - days * 864e5).toISOString();
const readable = (path: string) => {
  try { return decodeURI(path); } catch { return path; }
};

/** Activité d'un abonné : chiffres, parcours, pages, puis le fil. Cliquer un chiffre, une étape ou une page filtre le fil. */
export async function SubscriberActivity({ subscriberId, locale, query }: { subscriberId: string; locale: Locale; query: ActivityQuery }) {
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const days = PERIODS.find((d) => String(d) === query.days) ?? 30;
  const type = TYPES.find((x) => x === query.type);
  const page = typeof query.page === "string" && query.page.startsWith("/") ? query.page.slice(0, 200) : undefined;
  const shown = Math.min(MAX, Math.max(STEP, parseInt(typeof query.n === "string" ? query.n : "", 10) || STEP));
  const since = sinceDays(days);

  const supabase = await createClient();
  let list = supabase.from("subscriber_activity").select("id, type, page, source, amount_cents, at", { count: "exact" })
    .eq("subscriber_id", subscriberId).gte("at", since).order("at", { ascending: false }).order("id").limit(shown);
  if (type) list = list.eq("type", type);
  if (page) list = list.eq("page", page);
  const [sum, rows] = await Promise.all([supabase.rpc("subscriber_activity_summary", { p_subscriber: subscriberId, p_since: since }), list]);

  const title = <h2 id="activity">{t("activity.title")}</h2>;
  if (sum.error || rows.error) {
    console.error("activity read", sum.error?.code ?? rows.error?.code);
    return <section className="box">{title}<p className="note">{t("activity.unavailable")}</p></section>;
  }
  const { counts, pages, last_visit } = sum.data as Summary;
  const items = (rows.data ?? []) as Item[];
  const total = rows.count ?? items.length;
  const n = (k: Type) => counts[k] ?? 0;

  const href = (o: { days?: number; type?: string; page?: string; n?: number }) => {
    const q = new URLSearchParams({ days: String(o.days ?? days) });
    if (o.type) q.set("type", o.type);
    if (o.page) q.set("page", o.page);
    if (o.n) q.set("n", String(o.n));
    return `?${q}`;
  };
  const toggleType = (k: Type) => href({ type: type === k ? undefined : k, page });
  const togglePage = (p: string) => href({ type, page: page === p ? undefined : p });
  const when = (iso: string) => f.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" });
  const top = Math.max(1, ...FUNNEL.map(n));

  // Jamais venu sur la période : le fil suffit, pas de tableau de zéros
  const quiet = !type && !page && !pages.length && !CARDS.some((k) => n(k));
  return (
    <section className="box">
      <div className="row between">
        <span>{title}<span className="s">{last_visit ? t("activity.lastVisit", { date: when(last_visit) }) : t("activity.noVisit")}</span></span>
        <nav className="lang" aria-label={t("activity.period")}>
          {PERIODS.map((d) => <Link key={d} href={href({ days: d, type, page })} scroll={false} aria-current={d === days ? "true" : undefined}>{t("activity.days", { n: d })}</Link>)}
        </nav>
      </div>
      {!quiet && <>
      <div className="act-cards">
        {CARDS.map((k) => (
          <Link key={k} className="act-card" href={toggleType(k)} scroll={false} aria-current={type === k ? "true" : undefined}>
            <b>{f.number(n(k))}</b><span>{t(`activity.card.${k}`)}</span>
          </Link>
        ))}
      </div>
      <div className="duo">
        <div className="stack act-col">
          <h3>{t("activity.funnel")}</h3>
          <div>
            {FUNNEL.map((k) => (
              <Link key={k} className="act-bar" href={toggleType(k)} scroll={false} aria-current={type === k ? "true" : undefined}>
                <span>{t(`activity.type.${k}`)}</span><b>{f.number(n(k))}</b>
                <span className="gauge" aria-hidden="true"><i style={{ width: `${(n(k) / top) * 100}%` }} /></span>
              </Link>
            ))}
          </div>
        </div>
        <div className="stack act-col">
          <h3>{t("activity.pages")}</h3>
          {pages.length ? (
            <div>
              {pages.map((p) => (
                <Link key={p.page} className="act-bar" href={togglePage(p.page)} scroll={false} aria-current={page === p.page ? "true" : undefined}>
                  <span className="act-path">{readable(p.page)}</span><b>{f.number(p.n)}</b>
                  <span className="gauge" aria-hidden="true"><i style={{ width: `${(p.n / pages[0].n) * 100}%` }} /></span>
                </Link>
              ))}
            </div>
          ) : <p className="note">{t("activity.noPages")}</p>}
        </div>
      </div>
      </>}
      <div className="row between">
        <h3>{t("activity.feed")}</h3>
        <span className="row">
          {(type || page) && <Link className="tag act-clear" href={href({})} scroll={false}>{[type && t(`activity.type.${type}`), page && readable(page)].filter(Boolean).join(" · ")} <span aria-hidden="true">✕</span><span className="sr">{t("activity.clear")}</span></Link>}
          <span className="s">{t("activity.count", { n: total })}</span>
        </span>
      </div>
      {items.length ? (
        <ul className="act-feed">
          {items.map((e) => (
            <li key={e.id} className="li">
              <i className={`act-dot ${e.type}`} aria-hidden="true" />
              <b>{t(`activity.type.${e.type}`)}</b>
              <span className="s act-what">
                {[e.page && readable(e.page), e.source && t("activity.from", { source: e.source }), e.amount_cents !== null && f.number(e.amount_cents / 100, { style: "currency", currency: "EUR" })].filter(Boolean).join(" · ")}
              </span>
              <time className="s" dateTime={e.at}>{when(e.at)}</time>
            </li>
          ))}
        </ul>
      ) : <p className="note">{t("activity.empty")}</p>}
      {total > items.length && shown < MAX && <div><Link className="ghost" href={href({ type, page, n: shown + STEP })} scroll={false}>{t("activity.more")}</Link></div>}
      {!quiet && <p className="note">{t("activity.hint")}</p>}
    </section>
  );
}
