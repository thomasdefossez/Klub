import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { LockMailing, ReturnButton } from "@/components/MailingForms";
import { Submit } from "@/components/Submit";
import { isLocale, type Locale } from "@/i18n/routing";
import { deleteMailing } from "@/lib/actions/mailings";
import { canEditSubscribers, requireTenant } from "@/lib/dal";
import { ASIDE, type Aside } from "@/lib/mailings";
import { hasOption } from "@/lib/options";
import { createClient } from "@/lib/supabase/server";
import { likeSafe, uuidSchema } from "@/lib/validation";

const PER = 25;
const SHOWN = 20; // par raison : au-delà, on affiche le nombre restant
type Mailing = { id: string; title: string; ship_on: string; status: "draft" | "ready"; copies: number | null; aside: number | null };
type Props = { m: Mailing; locale: Locale; edit: boolean };

export default async function MailingPage({ params, searchParams }: { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ q?: string; p?: string }> }) {
  const { locale, id } = await params;
  if (!isLocale(locale) || !uuidSchema.safeParse(id).success) notFound();
  const { tenant, role } = await requireTenant(locale);
  if (!(await hasOption(tenant.id, "print"))) notFound();
  const t = await getTranslations({ locale, namespace: "mailing" });
  const f = await getFormatter({ locale });
  const supabase = await createClient();
  const { data } = await supabase.from("mailings").select("id, title, ship_on, status, copies, aside").eq("id", id).eq("tenant_id", tenant.id).maybeSingle();
  if (!data) notFound();
  const m = data as Mailing;
  const edit = canEditSubscribers(role);
  return (
    <>
      <div><Link className="ghost" href={`/${locale}/app/mailings`}>{t("all")}</Link></div>
      <div className="row between">
        <div><h1 style={{ fontSize: "clamp(24px,3vw,34px)", overflowWrap: "anywhere" }}>{m.title}</h1><span className="s">{t("shipDate", { date: f.dateTime(new Date(`${m.ship_on}T12:00:00Z`), { dateStyle: "long", timeZone: "UTC" }) })}</span></div>
        <span className={`tag ${m.status === "ready" ? "active" : "pending"}`} style={{ fontSize: 14, padding: "6px 14px" }}>{t(`status.${m.status}`)}</span>
      </div>
      {m.status === "draft" ? <Draft m={m} locale={locale} edit={edit} /> : <Ready m={m} locale={locale} edit={edit} query={await searchParams} />}
    </>
  );
}

/** Avant validation : combien d'exemplaires, et qui est mis de côté. Recalculé à chaque visite. */
async function Draft({ m, locale, edit }: Props) {
  const t = await getTranslations({ locale, namespace: "mailing" });
  const supabase = await createClient();
  const [counts, ...lists] = await Promise.all([
    supabase.rpc("mailing_counts", { p_mailing: m.id }),
    // Les noms et e-mails sont réservés à ceux qui peuvent modifier les abonnés (la base ne les donne qu'à eux)
    ...(edit ? ASIDE : []).map((reason) => supabase.rpc("mailing_candidates", { p_mailing: m.id }).select("subscriber_id, email, recipient, reason").eq("reason", reason).order("email").limit(SHOWN)),
  ]);
  // Un compte faux ferait imprimer trop ou trop peu : mieux vaut une page d'erreur
  const failed = counts.error ?? lists.find((l) => l.error)?.error;
  if (failed) throw new Error(`mailing: ${failed.code}`);
  const n = new Map((counts.data as { reason: Aside | null; n: number }[]).map((r) => [r.reason, Number(r.n)]));
  const send = n.get(null) ?? 0;
  const aside = ASIDE.map((reason, i) => ({ reason, n: n.get(reason) ?? 0, people: (lists[i]?.data ?? []) as { subscriber_id: string; email: string; recipient: string | null }[] })).filter((r) => r.n > 0);
  return (
    <>
      <section className="box">
        <div className="row"><span className="ship-n">{send}</span><b style={{ flex: "1 1 200px" }}>{t("toSend", { n: send })}</b></div>
        {send === 0 && <p className="note" style={{ margin: 0 }}>{t("err.empty")}</p>}
        {edit && send > 0 && <><p className="hint">{t("lockHelp")}</p><LockMailing id={m.id} n={send} /></>}
      </section>
      {aside.length > 0 && (
        <section className="box">
          <div><h2>{t("aside")}</h2><p className="hint">{t("asideHelp")}</p></div>
          {aside.map((r) => (
            <details key={r.reason}>
              <summary>{t(`reason.${r.reason}`, { n: r.n })}</summary>
              <p className="hint" style={{ marginTop: 8 }}>{t(`fix.${r.reason}`)}</p>
              <div className="list">
                {r.people.map((s) => <Link key={s.subscriber_id} className="li" href={`/${locale}/app/subscribers/${s.subscriber_id}${r.reason === "address" || r.reason === "missing" ? "#address" : ""}`}><span className="ship-who"><b>{s.recipient ?? s.email}</b>{s.recipient && <><br /><span className="s">{s.email}</span></>}</span></Link>)}
              </div>
              {edit && r.n > r.people.length && <p className="note">{t("more", { n: r.n - r.people.length })}</p>}
            </details>
          ))}
        </section>
      )}
      {edit && <form action={deleteMailing}><input type="hidden" name="locale" value={locale} /><input type="hidden" name="id" value={m.id} /><Submit className="ghost danger">{t("delete")}</Submit></form>}
    </>
  );
}

/** Après validation : le fichier de l'imprimeur, puis les exemplaires pour noter ceux qui reviennent. */
async function Ready({ m, locale, edit, query }: Props & { query: { q?: string; p?: string } }) {
  const t = await getTranslations({ locale });
  const q = typeof query.q === "string" ? query.q.slice(0, 60) : "";
  const page = Math.max(1, Math.min(10000, parseInt(typeof query.p === "string" ? query.p : "1", 10) || 1));
  const supabase = await createClient();
  let lines = supabase.from("mailing_lines").select("id, subscriber_id, recipient, postcode, city, returned_at", { count: "exact" }).eq("mailing_id", m.id).order("recipient").order("id").range((page - 1) * PER, page * PER - 1);
  const term = likeSafe(q).replace(/[,()"]/g, "");
  if (term) lines = lines.or(`recipient.ilike.%${term}%,postcode.ilike.${term}%,city.ilike.%${term}%`);
  const [{ data, count }, { count: back }] = await Promise.all([lines, supabase.from("mailing_lines").select("id", { count: "exact", head: true }).eq("mailing_id", m.id).not("returned_at", "is", null)]);
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PER));
  const href = (n: number) => `?${new URLSearchParams({ ...(q && { q }), p: String(n) })}`;
  return (
    <>
      <section className="box">
        <div className="row"><span className="ship-n">{m.copies}</span><b style={{ flex: "1 1 200px" }}>{t("mailing.locked", { n: m.copies ?? 0 })}<br /><span className="s">{t("mailing.lockedMore", { aside: m.aside ?? 0, back: back ?? 0 })}</span></b></div>
        {edit && <><p className="hint">{t("mailing.fileHelp")}</p><div><a className="btn" href={`/api/mailings/${m.id}/export?l=${locale}`} download>{t("mailing.file")}</a></div></>}
      </section>
      {edit && (
        <>
      <section className="box">
        <div><h2>{t("mailing.returns")}</h2><p className="hint">{t("mailing.returnsHelp")}</p></div>
        <form role="search" style={{ maxWidth: 400 }}>
          <label className="sr" htmlFor="q">{t("mailing.search")}</label>
          <input id="q" type="search" name="q" defaultValue={q} maxLength={60} placeholder={t("mailing.search")} />
        </form>
        {data?.length ? (
          <div className="list">
            {data.map((l) => (
              <div className="li" key={l.id}>
                <span className="ship-who"><Link href={`/${locale}/app/subscribers/${l.subscriber_id}#address`}><b>{l.recipient}</b></Link><br /><span className="s">{l.postcode} {l.city}</span></span>
                {l.returned_at && <span className="tag failed">{t("mailing.returned")}</span>}
                {edit && <ReturnButton id={l.id} returned={!!l.returned_at} name={l.recipient} />}
              </div>
            ))}
          </div>
        ) : <p className="note" style={{ margin: 0 }}>{t(q ? "mailing.noMatch" : "mailing.erased")}</p>}
      </section>
        </>
      )}
      {edit && pages > 1 && (
        <nav className="row between" aria-label={t("subs.pager")}>
          {page > 1 ? <Link className="ghost" href={href(page - 1)} rel="prev">{t("subs.prev")}</Link> : <span />}
          <span className="s">{t("subs.page", { from: (page - 1) * PER + 1, to: Math.min(page * PER, total), total })}</span>
          {page < pages ? <Link className="ghost" href={href(page + 1)} rel="next">{t("subs.next")}</Link> : <span />}
        </nav>
      )}
    </>
  );
}
