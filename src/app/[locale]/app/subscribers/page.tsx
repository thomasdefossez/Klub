import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { requireTenant } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { likeSafe } from "@/lib/validation";
import { initials } from "@/lib/initials";

export default async function Subscribers({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ q?: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { q = "" } = await searchParams;
  const { tenant } = await requireTenant(locale);
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const supabase = await createClient();
  let query = supabase.from("subscribers").select("id, email, first_name, last_name, status, created_at, offers(kind)").eq("tenant_id", tenant.id).order("created_at", { ascending: false }).limit(100);
  const term = typeof q === "string" ? likeSafe(q) : "";
  if (term) query = query.or(`email.ilike.%${term.replace(/[,()]/g, "")}%,last_name.ilike.%${term.replace(/[,()]/g, "")}%`);
  const { data } = await query;
  return (
    <>
      <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.subs")}</h1>
      <form role="search" style={{ maxWidth: 400 }}>
        <label className="sr" htmlFor="q">{t("subs.search")}</label>
        <input id="q" type="search" name="q" defaultValue={typeof q === "string" ? q.slice(0, 60) : ""} maxLength={60} placeholder={t("subs.search")} />
      </form>
      <section className="box">
        {data?.length ? (
          <div className="list">
            {data.map((s) => {
              const name = [s.first_name, s.last_name].filter(Boolean).join(" ") || s.email;
              const kind = (Array.isArray(s.offers) ? s.offers[0] : s.offers)?.kind as string | undefined;
              return (
                <Link key={s.id} className="li" href={`/${locale}/app/subscribers/${s.id}`}>
                  <span className="av">{initials(name)}</span>
                  <span style={{ flex: 1 }}><b>{name}</b><br /><span className="s">{s.email} · {f.dateTime(new Date(s.created_at), { dateStyle: "medium" })}</span></span>
                  {kind && <span className="tag">{t(`offer.${kind}`)}</span>}
                  <span className={`tag ${s.status}`}>{t(`subs.status.${s.status}`)}</span>
                </Link>
              );
            })}
          </div>
        ) : <p className="note">{t("subs.none")}</p>}
      </section>
    </>
  );
}
