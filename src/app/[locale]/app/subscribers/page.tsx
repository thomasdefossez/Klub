import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { requireTenant } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { likeSafe } from "@/lib/validation";
import { initials } from "@/lib/initials";
import { subscriberName } from "@/lib/subscriber-name";
import { RemindersCard } from "@/components/RemindersCard";

export default async function Subscribers({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ q?: string; p?: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { q = "", p = "1" } = await searchParams;
  const PER = 25;
  const page = Math.max(1, Math.min(10000, parseInt(typeof p === "string" ? p : "1", 10) || 1));
  const { tenant, role } = await requireTenant(locale);
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const supabase = await createClient();
  let query = supabase.from("subscribers").select("id, email, first_name, last_name, status, started_at, anonymized_at, offers(kind)", { count: "exact" }).eq("tenant_id", tenant.id).order("started_at", { ascending: false }).order("id").range((page - 1) * PER, page * PER - 1);
  const term = typeof q === "string" ? likeSafe(q) : "";
  if (term) query = query.or(`email.ilike.%${term.replace(/[,()]/g, "")}%,last_name.ilike.%${term.replace(/[,()]/g, "")}%,first_name.ilike.%${term.replace(/[,()]/g, "")}%`);
  const { data, count } = await query;
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PER));
  const qs = (n: number) => `?${new URLSearchParams({ ...(term ? { q: String(q).slice(0, 60) } : {}), p: String(n) })}`;
  return (
    <>
      <div className="row between">
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.subs")}</h1>
        <span className="s">{t("subs.total", { n: total })}</span>
      </div>
      <RemindersCard tenantId={tenant.id} role={role} locale={locale} />
      <form role="search" style={{ maxWidth: 400 }}>
        <label className="sr" htmlFor="q">{t("subs.search")}</label>
        <input id="q" type="search" name="q" defaultValue={typeof q === "string" ? q.slice(0, 60) : ""} maxLength={60} placeholder={t("subs.search")} />
      </form>
      <section className="box">
        {data?.length ? (
          <div className="list">
            {data.map((s) => {
              const name = subscriberName(s, t("subs.anon.name"));
              const kind = (Array.isArray(s.offers) ? s.offers[0] : s.offers)?.kind as string | undefined;
              return (
                <Link key={s.id} className="li" href={`/${locale}/app/subscribers/${s.id}`}>
                  <span className="av">{initials(name)}</span>
                  <span style={{ flex: 1 }}><b>{name}</b><br /><span className="s">{!s.anonymized_at && `${s.email} · `}{f.dateTime(new Date(s.started_at), { dateStyle: "medium" })}</span></span>
                  {kind && <span className="tag">{t(`offer.${kind}`)}</span>}
                  <span className={`tag ${s.status}`}>{t(`subs.status.${s.status}`)}</span>
                </Link>
              );
            })}
          </div>
        ) : <p className="note">{t("subs.none")}</p>}
      </section>
      {pages > 1 && (
        <nav className="row between" aria-label={t("subs.pager")}>
          {page > 1 ? <Link className="ghost" href={qs(page - 1)} rel="prev">{t("subs.prev")}</Link> : <span />}
          <span className="s">{t("subs.page", { from: (page - 1) * PER + 1, to: Math.min(page * PER, total), total })}</span>
          {page < pages ? <Link className="ghost" href={qs(page + 1)} rel="next">{t("subs.next")}</Link> : <span />}
        </nav>
      )}
    </>
  );
}
