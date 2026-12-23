import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { requireTenant } from "@/lib/dal";
import { bounds } from "@/lib/dashboard";
import { createClient } from "@/lib/supabase/server";
import { likeSafe } from "@/lib/validation";
import { initials } from "@/lib/initials";
import { subscriberName } from "@/lib/subscriber-name";
import { RemindersCard } from "@/components/RemindersCard";

// Une ligne de la fonction SQL subscriber_lists (migration 21)
type Row = {
  id: string; email: string; first_name: string | null; last_name: string | null; anonymized_at: string | null;
  status: "active" | "paused" | "cancelled"; started_at: string; offer_kind: string | null;
  last_visit: string | null; quiet_since: string | null; failed_at: string | null; next_on: string | null;
  at_risk: boolean; failed: boolean; fresh: boolean;
};

const LISTS = ["all", "risk", "failed", "new"] as const;
type List = (typeof LISTS)[number];
// Liste -> colonne qui la filtre, et ordre d'affichage (le plus urgent ou le plus récent en premier)
const FILTER = { risk: "at_risk", failed: "failed", new: "fresh" } as const;
const ORDER: Record<List, { by: keyof Row; ascending: boolean }> = {
  all: { by: "started_at", ascending: false },
  risk: { by: "quiet_since", ascending: true },
  failed: { by: "failed_at", ascending: false },
  new: { by: "started_at", ascending: false },
};
const PER = 25;

export default async function Subscribers({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ q?: string; p?: string; list?: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const sp = await searchParams;
  const list: List = LISTS.find((l) => l === sp.list) ?? "all";
  const q = typeof sp.q === "string" ? sp.q.slice(0, 60) : "";
  const page = Math.max(1, Math.min(10000, parseInt(typeof sp.p === "string" ? sp.p : "1", 10) || 1));
  const { tenant, role } = await requireTenant(locale);
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const supabase = await createClient();

  const { now, monthStart } = bounds();
  const args = { p_tenant: tenant.id, p_month: monthStart.toISOString() };
  let query = supabase.rpc("subscriber_lists", args, { count: "exact" });
  if (list !== "all") query = query.eq(FILTER[list], true);
  const term = likeSafe(q).replace(/[,()]/g, "");
  if (term) query = query.or(`email.ilike.%${term}%,last_name.ilike.%${term}%,first_name.ilike.%${term}%`);
  const [rowsQ, countsQ, tenantQ] = await Promise.all([
    query.order(ORDER[list].by, { ascending: ORDER[list].ascending }).order("id").range((page - 1) * PER, page * PER - 1),
    supabase.rpc("subscriber_list_counts", args),
    supabase.from("tenants").select("reminders_enabled").eq("id", tenant.id).maybeSingle(),
  ]);
  if (rowsQ.error) console.error("subscriber lists", rowsQ.error.code);
  const rows = (rowsQ.data ?? []) as Row[];
  const counts = countsQ.data as Record<List, number> | null;
  const remindersOn = (tenantQ.data as { reminders_enabled: boolean } | null)?.reminders_enabled ?? true;

  const total = rowsQ.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PER));
  const href = (l: List, n = 1, search = "") => {
    const s = new URLSearchParams({ ...(l !== "all" ? { list: l } : {}), ...(search ? { q: search } : {}), ...(n > 1 ? { p: String(n) } : {}) }).toString();
    return `/${locale}/app/subscribers${s ? `?${s}` : ""}`;
  };
  const day = (iso: string) => f.dateTime(new Date(iso), { dateStyle: "medium" });

  // Ce que la ligne dit de l'abonné, selon la liste ouverte
  const detail = (s: Row): { info: string; tag: string; tone: string } => {
    if (list === "risk" && s.quiet_since) {
      const n = Math.floor((now.getTime() - Date.parse(s.quiet_since)) / 864e5);
      return { info: s.last_visit ? t("subs.list.lastVisit", { date: day(s.last_visit) }) : t("subs.list.noVisit"), tag: t("subs.list.quiet", { n }), tone: "risk" };
    }
    if (list === "failed" && s.failed_at) {
      const info = !remindersOn ? "" : s.next_on ? t("subs.list.nextReminder", { date: day(s.next_on) }) : t("subs.list.allSent");
      return { info, tag: t("subs.list.refused", { date: day(s.failed_at) }), tone: "failed" };
    }
    if (list === "new") return { info: "", tag: t("subs.list.joined", { date: day(s.started_at) }), tone: "active" };
    const info = t("subs.list.since", { date: day(s.started_at) });
    if (s.failed) return { info, tag: t("subs.list.name.failed"), tone: "failed" };
    if (s.at_risk) return { info, tag: t("subs.list.name.risk"), tone: "risk" };
    return { info, tag: t(`subs.status.${s.status}`), tone: s.status };
  };
  const hint = list === "new" ? t("subs.list.hint.new", { date: f.dateTime(monthStart, { dateStyle: "long" }) }) : t(`subs.list.hint.${list === "failed" && !remindersOn ? "failedOff" : list}`);
  const empty = rowsQ.error ? t("subs.list.error") : term || list === "all" ? t("subs.none") : t(`subs.list.empty.${list}`);

  return (
    <>
      <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.subs")}</h1>
      <nav className="lists" aria-label={t("subs.list.nav")}>
        {LISTS.map((l) => (
          <Link key={l} href={href(l)} aria-current={l === list ? "page" : undefined}>
            <b>{counts ? f.number(counts[l]) : "–"}</b>
            <span>{t(`subs.list.name.${l}`)}</span>
          </Link>
        ))}
      </nav>
      {list === "failed" && <RemindersCard tenantId={tenant.id} role={role} locale={locale} />}
      <section className="box">
        <div className="row between">
          <div style={{ flex: "1 1 320px" }}>
            <h2>{list === "all" ? t("subs.list.title") : t(`subs.list.name.${list}`)}</h2>
            <p className="s" style={{ margin: "4px 0 0" }}>{hint}</p>
          </div>
          <form role="search" style={{ flex: "0 1 300px" }}>
            <label className="sr" htmlFor="q">{t("subs.search")}</label>
            {list !== "all" && <input type="hidden" name="list" value={list} />}
            <input key={list} id="q" type="search" name="q" defaultValue={q} maxLength={60} placeholder={t("subs.search")} />
          </form>
        </div>
        {rows.length ? (
          <div className="list">
            {rows.map((s) => {
              const name = subscriberName(s, t("subs.anon.name"));
              const d = detail(s);
              const sub = [s.anonymized_at ? "" : s.email, s.offer_kind ? t(`offer.${s.offer_kind}`) : ""].filter(Boolean).join(" · ");
              return (
                <Link key={s.id} className="li" href={`/${locale}/app/subscribers/${s.id}`}>
                  <span className="av">{initials(name)}</span>
                  <span style={{ flex: "1 1 200px", overflowWrap: "anywhere" }}><b>{name}</b><br /><span className="s">{sub}</span></span>
                  {d.info && <span className="s">{d.info}</span>}
                  <span className={`tag ${d.tone}`}>{d.tag}</span>
                </Link>
              );
            })}
          </div>
        ) : <p className="note">{empty}</p>}
      </section>
      {pages > 1 && (
        <nav className="row between" aria-label={t("subs.pager")}>
          {page > 1 ? <Link className="ghost" href={href(list, page - 1, q)} rel="prev">{t("subs.prev")}</Link> : <span />}
          <span className="s">{t("subs.page", { from: (page - 1) * PER + 1, to: Math.min(page * PER, total), total })}</span>
          {page < pages ? <Link className="ghost" href={href(list, page + 1, q)} rel="next">{t("subs.next")}</Link> : <span />}
        </nav>
      )}
    </>
  );
}
