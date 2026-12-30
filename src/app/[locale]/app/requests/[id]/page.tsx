import Link from "next/link";
import { Fragment } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { RequestReply } from "@/components/RequestReply";
import { Submit } from "@/components/Submit";
import { setRequestStatus } from "@/lib/actions/requests";
import type { Exchange } from "@/lib/assistant";
import { canEditSubscribers, requireTenant } from "@/lib/dal";
import { initials } from "@/lib/initials";
import { hasOption } from "@/lib/options";
import type { RequestStatus } from "@/lib/requests";
import { subscriberName } from "@/lib/subscriber-name";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

export default async function RequestPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  if (!isLocale(locale) || !uuidSchema.safeParse(id).success) notFound();
  const { tenant, role } = await requireTenant(locale);
  if (!(await hasOption(tenant.id, "tickets"))) notFound();
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const supabase = await createClient();
  const [{ data: r }, { data: replies }, { data: settings }] = await Promise.all([
    supabase.from("support_requests").select("id, messages, status, created_at, subscriber_id, subscribers(email, first_name, last_name, org_name, anonymized_at)").eq("id", id).eq("tenant_id", tenant.id).maybeSingle(),
    supabase.from("support_replies").select("id, body, sent_at").eq("request_id", id).eq("tenant_id", tenant.id).order("sent_at"),
    supabase.from("assistant_settings").select("support_email").eq("tenant_id", tenant.id).maybeSingle(),
  ]);
  const sub = Array.isArray(r?.subscribers) ? r.subscribers[0] : r?.subscribers;
  if (!r || !sub) notFound();
  const name = subscriberName(sub, t("subs.anon.name"));
  const status = r.status as RequestStatus;
  const when = (d: string) => f.dateTime(new Date(d), { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris" });
  const edit = canEditSubscribers(role);
  return (
    <>
      <div><Link className="ghost" href={`/${locale}/app/requests?s=${status}`}>{t("req.all")}</Link></div>
      <div className="cols">
        <div className="side">
          <section className="box">
            <div className="row" style={{ flexWrap: "nowrap" }}>
              <span className="av" style={{ width: 52, height: 52, fontSize: 18 }}>{initials(name)}</span>
              <span style={{ flex: "1 1 180px" }}><h1 style={{ fontSize: "clamp(22px,2.4vw,28px)", overflowWrap: "anywhere" }}>{name}</h1><span className="s">{sub.email} · {t("req.received", { date: when(r.created_at) })}</span></span>
            </div>
            <div><span className={`tag ${status === "open" ? "pending" : "active"}`} style={{ fontSize: 14, padding: "6px 14px" }}>{t(`req.status.${status}`)}</span></div>
            <div className="row">
              <Link className="ghost" href={`/${locale}/app/subscribers/${r.subscriber_id}`}>{t("req.profile")}</Link>
              {edit && (
                <form action={setRequestStatus}>
                  <input type="hidden" name="id" value={r.id} /><input type="hidden" name="locale" value={locale} /><input type="hidden" name="status" value={status === "open" ? "done" : "open"} />
                  <Submit className="ghost">{t(status === "open" ? "req.close" : "req.reopen")}</Submit>
                </form>
              )}
            </div>
          </section>
        </div>
        <div className="main">
          <section className="box">
            <h2>{t("req.talk")}</h2>
            <ol className="talk">
              {(r.messages as Exchange[]).map((m, i) => (
                <Fragment key={i}>
                  <li className="them"><span className="s">{name}</span><p>{m.q}</p></li>
                  <li><span className="s">{t("req.assistant")}</span><p>{m.a}</p></li>
                </Fragment>
              ))}
              {replies?.map((x) => <li key={x.id} className="team"><span className="s">{t("req.team", { date: when(x.sent_at) })}</span><p>{x.body}</p></li>)}
            </ol>
          </section>
          <section className="box">
            <h2>{t("req.reply")}</h2>
            {!edit ? <p className="note">{t("req.readonly")}</p> : settings?.support_email ? <RequestReply id={r.id} email={sub.email} support={settings.support_email} /> : <p className="note">{t("req.noAddress")}</p>}
          </section>
        </div>
      </div>
    </>
  );
}
