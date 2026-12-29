import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import type { Exchange } from "@/lib/assistant";
import { requireTenant } from "@/lib/dal";
import { initials } from "@/lib/initials";
import { hasOption } from "@/lib/options";
import type { RequestStatus } from "@/lib/requests";
import { subscriberName } from "@/lib/subscriber-name";
import { createClient } from "@/lib/supabase/server";

const PER = 25;

export default async function Requests({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ s?: string; p?: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { s, p } = await searchParams;
  const status: RequestStatus = s === "done" ? "done" : "open";
  const page = Math.max(1, Math.min(10000, parseInt(typeof p === "string" ? p : "1", 10) || 1));
  const { tenant } = await requireTenant(locale);
  if (!(await hasOption(tenant.id, "tickets"))) notFound();
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const supabase = await createClient();
  // À traiter : la plus ancienne d'abord, c'est elle qui attend depuis le plus longtemps
  const { data, count } = await supabase
    .from("support_requests")
    .select("id, messages, created_at, subscribers(email, first_name, last_name, org_name, anonymized_at)", { count: "exact" })
    .eq("tenant_id", tenant.id)
    .eq("status", status)
    .order("created_at", { ascending: status === "open" })
    .order("id")
    .range((page - 1) * PER, page * PER - 1);
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PER));
  const href = (st: RequestStatus, n = 1) => `/${locale}/app/requests?${new URLSearchParams({ s: st, p: String(n) })}`;
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.requests")}</h1>
        <p className="hint">{t("req.lead")}</p>
      </div>
      <nav className="tabs" aria-label={t("req.filter")}>
        {(["open", "done"] as const).map((k) => <Link key={k} className="st" href={href(k)} aria-current={k === status ? "page" : undefined}>{t(`req.tab.${k}`)}</Link>)}
      </nav>
      <section className="box">
        {data?.length ? (
          <div className="list req-list">
            {data.map((r) => {
              const sub = Array.isArray(r.subscribers) ? r.subscribers[0] : r.subscribers;
              const name = sub ? subscriberName(sub, t("subs.anon.name")) : "";
              return (
                <Link key={r.id} className="li" href={`/${locale}/app/requests/${r.id}`}>
                  <span className="av">{initials(name)}</span>
                  <b className="req-who">{name}</b>
                  <span className="req-q">{(r.messages as Exchange[]).at(-1)?.q}</span>
                  <time className="s" dateTime={r.created_at}>{f.dateTime(new Date(r.created_at), { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" })}</time>
                </Link>
              );
            })}
          </div>
        ) : <p className="note">{t(`req.none.${status}`)}</p>}
      </section>
      {pages > 1 && (
        <nav className="row between" aria-label={t("subs.pager")}>
          {page > 1 ? <Link className="ghost" href={href(status, page - 1)} rel="prev">{t("subs.prev")}</Link> : <span />}
          <span className="s">{t("subs.page", { from: (page - 1) * PER + 1, to: Math.min(page * PER, total), total })}</span>
          {page < pages ? <Link className="ghost" href={href(status, page + 1)} rel="next">{t("subs.next")}</Link> : <span />}
        </nav>
      )}
    </>
  );
}
