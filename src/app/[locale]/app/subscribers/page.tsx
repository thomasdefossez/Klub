import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, canImport, requireTenant } from "@/lib/dal";
import { bounds } from "@/lib/dashboard";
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

// Une ligne de la fonction SQL subscriber_lists (migration 80)
type Row = {
  id: string; kind: "individual" | "organization"; org_name: string | null; email: string; first_name: string | null; last_name: string | null; anonymized_at: string | null;
  status: "active" | "paused" | "cancelled"; started_at: string; offer_kind: string | null; // « free » : accès offert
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
const TYPES = ["all", "individual", "organization", "free"] as const;
type Type = (typeof TYPES)[number];
const PER = 25;

export default async function Subscribers({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ q?: string; p?: string; list?: string; type?: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const sp = await searchParams;
  const list: List = LISTS.find((l) => l === sp.list) ?? "all";
  const type: Type = TYPES.find((x) => x === sp.type) ?? "all";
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
  if (type === "free") query = query.eq("offer_kind", "free");
  else if (type !== "all") query = query.eq("kind", type);
  const term = likeSafe(q).replace(/[,()]/g, "");
  if (term) query = query.or(`email.ilike.%${term}%,last_name.ilike.%${term}%,first_name.ilike.%${term}%,org_name.ilike.%${term}%`);
  const [rowsQ, countsQ, tenantQ, option, { count: orgs }, { count: frees }] = await Promise.all([
    query.order(ORDER[list].by, { ascending: ORDER[list].ascending }).order("id").range((page - 1) * PER, page * PER - 1),
    supabase.rpc("subscriber_list_counts", args),
    supabase.from("tenants").select("reminders_enabled").eq("id", tenant.id).maybeSingle(),
    hasOption(tenant.id, "institutions"),
    supabase.from("subscribers").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("kind", "organization"),
    supabase.from("subscribers").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("free", true),
  ]);
  const types = TYPES.filter((k) => k === "all" || (k === "free" ? !!frees : option || !!orgs));
  if (rowsQ.error) console.error("subscriber lists", rowsQ.error.code);
  const rows = (rowsQ.data ?? []) as Row[];
  const counts = countsQ.data as Record<List, number> | null;
  const remindersOn = (tenantQ.data as { reminders_enabled: boolean } | null)?.reminders_enabled ?? true;

  const ids = rows.map((s) => s.id);
  const [licenceRows, extraQ] = await Promise.all([
    option ? getInstitutions(tenant.id, rows.filter((s) => s.kind === "organization").map((s) => s.id)) : [],
    // Nom choisi pour l'offre, et nom du payeur, lu à part : la RLS réserve le nom du payeur à ceux qui gèrent les abonnés
    ids.length ? supabase.from("subscribers").select("id, payers(name), offers(name)").eq("tenant_id", tenant.id).in("id", ids) : null,
  ]);
  const licences = new Map(licenceRows.map((i) => [i.subscriber_id, i]));
  const nameIn = (x: unknown) => (Array.isArray(x) ? x[0] : x)?.name as string | null | undefined;
  const extra = new Map((extraQ?.data ?? []).map((s) => [s.id as string, { payer: nameIn(s.payers), offer: nameIn(s.offers) }]));
  const today = parisDay();
  const none = counts?.all === 0; // aucun abonné du tout : on montre par où commencer

  const total = rowsQ.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PER));
  const href = (l: List, n = 1, search = "", of: Type = type) => {
    const s = new URLSearchParams({ ...(l !== "all" ? { list: l } : {}), ...(of !== "all" ? { type: of } : {}), ...(search ? { q: search } : {}), ...(n > 1 ? { p: String(n) } : {}) }).toString();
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
  const empty = rowsQ.error ? t("subs.list.error") : term ? t("subs.none") : type !== "all" ? t(list === "all" ? "subs.type.none" : "subs.list.type") : list === "all" ? t("subs.none") : t(`subs.list.empty.${list}`);

  return (
    <>
      <div className="row between">
        <div><h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.subs")}</h1>{counts && <span className="s">{t("subs.total", { n: counts.all })}</span>}</div>
        <div className="row">
          {!none && canImport(role) && <Link className="ghost" href={`/${locale}/app/subscribers/import`}>{t("import.open")}</Link>}
          {canEditSubscribers(role) && <Link className="ghost" href={`/${locale}/app/subscribers/free`}>{t("free.add")}</Link>}
          {option && canEditSubscribers(role) && <Link className="btn" href={`/${locale}/app/subscribers/organization`}>{t("inst.add")}</Link>}
        </div>
      </div>
      {none ? (
        <section className="box">
          <p>{t("subs.start")}</p>
          <div className="row">{canImport(role) && <Link className="btn" href={`/${locale}/app/subscribers/import`}>{t("import.open")}</Link>}<a className="ghost" href={`/${locale}/s/${tenant.slug}`} target="_blank" rel="noopener">{t("brand.open")}</a></div>
        </section>
      ) : <>
      <nav className="lists" aria-label={t("subs.list.nav")}>
        {LISTS.map((l) => (
          <Link key={l} href={href(l)} aria-current={l === list ? "page" : undefined}>
            <b>{counts ? f.number(counts[l]) : "–"}</b>
            <span>{t(`subs.list.name.${l}`)}</span>
          </Link>
        ))}
      </nav>
      {list === "failed" && <RemindersCard tenantId={tenant.id} role={role} locale={locale} />}
      {types.length > 1 && (
        <nav className="chips" aria-label={t("subs.type.label")}>
          {types.map((k) => <Link key={k} className="chip" href={href(list, 1, q, k)} aria-current={k === type ? "true" : undefined}>{t(`subs.type.${k}`)}</Link>)}
        </nav>
      )}
      <section className="box">
        <div className="row between">
          <div style={{ flex: "1 1 320px" }}>
            <h2>{list === "all" ? t("subs.list.title") : t(`subs.list.name.${list}`)}</h2>
            <p className="s" style={{ margin: "4px 0 0" }}>{hint}</p>
          </div>
          <form role="search" style={{ flex: "0 1 300px" }}>
            <label className="sr" htmlFor="q">{t("subs.search")}</label>
            {list !== "all" && <input type="hidden" name="list" value={list} />}
            {type !== "all" && <input type="hidden" name="type" value={type} />}
            <input key={list} id="q" type="search" name="q" defaultValue={q} maxLength={60} placeholder={t("subs.search")} />
          </form>
        </div>
        {rows.length ? (
          <div className="list sub-list">
            {rows.map((s) => {
              const name = subscriberName(s, t("subs.anon.name"));
              const d = detail(s);
              const { payer, offer } = extra.get(s.id) ?? {};
              const licence = s.status === "active" ? licences.get(s.id) : undefined;
              const state = licence && institutionState(licence, today);
              const plan = [s.offer_kind === "free" ? t("free.name") : offer ?? (s.offer_kind ? t(`offer.${s.offer_kind}`) : ""), payer ? t("payer.by", { name: payer }) : ""].filter(Boolean).join(" · ");
              return (
                <Link key={s.id} className="li" href={`/${locale}/app/subscribers/${s.id}`}>
                  <span className="av">{initials(name)}</span>
                  <span className="who"><b>{name}</b>{!s.anonymized_at && <><br /><span className="s">{s.email}</span></>}</span>
                  <span className="s sub-plan">{plan}</span>
                  <span className="s sub-info">{d.info}</span>
                  <span className="sub-tags">
                    {s.kind === "organization" && <span className="tag">{t("subs.type.one")}</span>}
                    {state && state !== "active" && <InstitutionTag state={state} />}
                    <span className={`tag ${d.tone}`}>{d.tag}</span>
                  </span>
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
      </>}
    </>
  );
}
