import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, requireTenant } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { likeSafe } from "@/lib/validation";
import { initials } from "@/lib/initials";
import { subscriberName } from "@/lib/subscriber-name";
import { InstitutionTag } from "@/components/InstitutionParts";
import { getInstitutions } from "@/lib/institutions";
import { institutionState } from "@/lib/institutions-rules";
import { hasOption } from "@/lib/options";
import { parisDay } from "@/lib/options-rules";
import { RemindersCard } from "@/components/RemindersCard";

const TYPES = ["all", "individual", "organization", "free"] as const;

export default async function Subscribers({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ q?: string; p?: string; type?: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { q = "", p = "1", type: wanted } = await searchParams;
  const type = TYPES.find((x) => x === wanted) ?? "all";
  const PER = 25;
  const page = Math.max(1, Math.min(10000, parseInt(typeof p === "string" ? p : "1", 10) || 1));
  const { tenant, role } = await requireTenant(locale);
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const supabase = await createClient();
  let query = supabase.from("subscribers").select("id, email, first_name, last_name, org_name, kind, free, status, started_at, anonymized_at, offers(kind), payers(name)", { count: "exact" }).eq("tenant_id", tenant.id).order("started_at", { ascending: false }).order("id").range((page - 1) * PER, page * PER - 1);
  const term = typeof q === "string" ? likeSafe(q) : "";
  if (term) query = query.or(`email.ilike.%${term.replace(/[,()]/g, "")}%,last_name.ilike.%${term.replace(/[,()]/g, "")}%,first_name.ilike.%${term.replace(/[,()]/g, "")}%,org_name.ilike.%${term.replace(/[,()]/g, "")}%`);
  if (type === "free") query = query.eq("free", true);
  else if (type !== "all") query = query.eq("kind", type);
  const [{ data, count }, option, { count: orgs }, { count: frees }] = await Promise.all([
    query,
    hasOption(tenant.id, "institutions"),
    supabase.from("subscribers").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("kind", "organization"),
    supabase.from("subscribers").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("free", true),
  ]);
  const types = TYPES.filter((k) => k === "all" || (k === "free" ? !!frees : option || !!orgs));
  const licences = new Map((option ? await getInstitutions(tenant.id, (data ?? []).filter((s) => s.kind === "organization").map((s) => s.id)) : []).map((i) => [i.subscriber_id, i]));
  const today = parisDay();
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PER));
  const qs = (n: number, of: string = type) => `?${new URLSearchParams({ ...(term ? { q: String(q).slice(0, 60) } : {}), ...(of !== "all" ? { type: of } : {}), p: String(n) })}`;
  const none = !total && !term && type === "all" && page === 1; // aucun abonné du tout : on montre par où commencer
  return (
    <>
      <div className="row between">
        <div><h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.subs")}</h1><span className="s">{t("subs.total", { n: total })}</span></div>
        {canEditSubscribers(role) && <div className="row">
          <Link className="ghost" href={`/${locale}/app/subscribers/free`}>{t("free.add")}</Link>
          {option && <Link className="btn" href={`/${locale}/app/subscribers/organization`}>{t("inst.add")}</Link>}
        </div>}
      </div>
      {!none && <RemindersCard tenantId={tenant.id} role={role} locale={locale} />}
      {!none && <form role="search" style={{ maxWidth: 400 }}>
        <label className="sr" htmlFor="q">{t("subs.search")}</label>
        {type !== "all" && <input type="hidden" name="type" value={type} />}
        <input id="q" type="search" name="q" defaultValue={typeof q === "string" ? q.slice(0, 60) : ""} maxLength={60} placeholder={t("subs.search")} />
      </form>}
      {!none && types.length > 1 && (
        <nav className="chips" aria-label={t("subs.type.label")}>
          {types.map((k) => <Link key={k} className="chip" href={qs(1, k)} aria-current={k === type ? "true" : undefined}>{t(`subs.type.${k}`)}</Link>)}
        </nav>
      )}
      <section className="box">
        {data?.length ? (
          <div className="list">
            {data.map((s) => {
              const name = subscriberName(s, t("subs.anon.name"));
              const kind = (Array.isArray(s.offers) ? s.offers[0] : s.offers)?.kind as string | undefined;
              const payer = (Array.isArray(s.payers) ? s.payers[0] : s.payers)?.name as string | undefined;
              const licence = s.status === "active" ? licences.get(s.id) : undefined;
              const state = licence && institutionState(licence, today);
              return (
                <Link key={s.id} className="li" href={`/${locale}/app/subscribers/${s.id}`}>
                  <span className="av">{initials(name)}</span>
                  <span className="who"><b>{name}</b><br /><span className="s">{!s.anonymized_at && `${s.email} · `}{f.dateTime(new Date(s.started_at), { dateStyle: "medium" })}{payer && ` · ${t("payer.by", { name: payer })}`}</span></span>
                  {s.kind === "organization" && <span className="tag">{t("subs.type.one")}</span>}
                  {state && state !== "active" && <InstitutionTag state={state} />}
                  {s.free && <span className="tag">{t("free.tag")}</span>}
                  {kind && <span className="tag">{t(`offer.${kind}`)}</span>}
                  <span className={`tag ${s.status}`}>{t(`subs.status.${s.status}`)}</span>
                </Link>
              );
            })}
          </div>
        ) : none ? (
          <>
            <p>{t("subs.start")}</p>
            <div className="row"><a className="ghost" href={`/${locale}/s/${tenant.slug}`} target="_blank" rel="noopener">{t("brand.open")}</a></div>
          </>
        ) : <p className="note">{t(type !== "all" && !term ? "subs.type.none" : "subs.none")}</p>}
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
