import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { canAnonymize, canEditSubscribers, requireTenant } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";
import { saveNote, setStatus } from "@/lib/actions/subscribers";
import { initials } from "@/lib/initials";
import { subscriberName } from "@/lib/subscriber-name";
import { LicenceCards } from "@/components/LicenceCards";
import { EInvoicesCard } from "@/components/EInvoicesCard";
import { FreeUntilForm } from "@/components/FreeAccessForms";
import { PayerCard } from "@/components/PayerCard";
import { getInstitutions } from "@/lib/institutions";
import { institutionState } from "@/lib/institutions-rules";
import { hasOption } from "@/lib/options";
import { parisDay } from "@/lib/options-rules";
import { AnonymizeCard } from "@/components/AnonymizeCard";
import { AddressCard } from "@/components/AddressCard";
import { SubscriberActivity, type ActivityQuery } from "@/components/SubscriberActivity";

const NOTICES = ["stripe", "ended", "offered", "offeredNoMail"] as const;

function StatusBtn({ id, locale, to, label, cls = "ghost" }: { id: string; locale: string; to: string; label: string; cls?: string }) {
  return (
    <form action={setStatus}><input type="hidden" name="id" value={id} /><input type="hidden" name="locale" value={locale} /><input type="hidden" name="status" value={to} /><button className={cls} type="submit">{label}</button></form>
  );
}

export default async function Subscriber({ params, searchParams }: { params: Promise<{ locale: string; id: string }>; searchParams: Promise<ActivityQuery> }) {
  const { locale, id } = await params;
  if (!isLocale(locale) || !uuidSchema.safeParse(id).success) notFound();
  const query = await searchParams;
  const { confirm, n } = query;
  const notice = NOTICES.find((x) => x === n);
  const { tenant, role } = await requireTenant(locale);
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const supabase = await createClient();
  const { data: s } = await supabase.from("subscribers").select("id, email, first_name, last_name, org_name, kind, free, free_until, siren, vat_number, payer_id, offer_id, status, started_at, note, anonymized_at, stripe_customer_id, stripe_subscription_id, cancel_at_period_end, current_period_end, price_cents, offers(kind, name, price_cents)").eq("id", id).eq("tenant_id", tenant.id).maybeSingle();
  if (!s) notFound();
  const { data: pays } = await supabase.from("payments").select("id, amount_cents, status, paid_at").eq("subscriber_id", id).order("paid_at", { ascending: false }).limit(24);
  const offer = Array.isArray(s.offers) ? s.offers[0] : s.offers;
  const amount: number | undefined = s.price_cents ?? offer?.price_cents; // ce qu'il paie, même si le prix de l'offre a changé depuis
  const name = subscriberName(s, t("subs.anon.name"));
  const eur = (c: number) => f.number(c / 100, { style: "currency", currency: "EUR" });
  const edit = canEditSubscribers(role);
  const org = s.kind === "organization";
  const open = org && (await hasOption(tenant.id, "institutions"));
  const licence = open ? (await getInstitutions(tenant.id, [s.id]))[0] : undefined;
  const today = parisDay();
  const contact = org && [s.first_name, s.last_name].filter(Boolean).join(" ");
  const freeEnd = s.free_until && f.dateTime(new Date(`${s.free_until}T12:00:00Z`), { dateStyle: "long", timeZone: "Europe/Paris" });
  const freeEnded = !!s.free_until && s.free_until < today;
  const ended = freeEnded || (!!licence && institutionState(licence, today) === "ended"); // se prolonge, au lieu de se réactiver
  // Payé par Stripe : la période en cours va à son terme, et un abonnement fini ne se rouvre pas d'ici
  const billed = !!s.stripe_subscription_id;
  const planned = billed && s.cancel_at_period_end && s.status !== "cancelled";
  const until = s.current_period_end ? f.dateTime(new Date(s.current_period_end), { dateStyle: "long", timeZone: "Europe/Paris" }) : null;
  const later = billed && s.status === "active"; // résilier n'arrête l'accès qu'à la fin de la période
  return (
    <>
      <div><Link className="ghost" href={`/${locale}/app/subscribers`}>{t("subs.all")}</Link></div>
      <section className="box">
        <div className="row">
          <span className="av" style={{ width: 64, height: 64, fontSize: 22 }}>{initials(name)}</span>
          <span className="who"><h1 style={{ fontSize: "clamp(24px,3vw,34px)" }}>{name}</h1><span className="s">{contact && `${contact} · `}{!s.anonymized_at && `${s.email} · `}{t("subs.since", { date: f.dateTime(new Date(s.started_at), { dateStyle: "long" }) })}</span></span>
          {org && <span className="tag" style={{ fontSize: 14, padding: "6px 14px" }}>{t("subs.type.one")}</span>}
          <span className={`tag ${s.status}`} style={{ fontSize: 14, padding: "6px 14px" }}>{t(`subs.status.${s.status}`)}</span>
        </div>
        {!org && <div className="facts">
          <div className="fact"><span className="s">{t("subs.plan")}</span><b>{s.free ? t("free.name") : offer ? (offer.name ?? t(`offer.${offer.kind}`)) : "·"}</b></div>
          {s.free
            ? <div className="fact"><span className="s">{t("free.until")}</span><b>{freeEnd ?? t("free.noEnd")}</b></div>
            : <div className="fact"><span className="s">{t("subs.amount")}</span><b>{amount === undefined ? "·" : eur(amount)}</b></div>}
        </div>}
        {org && !open && <p className="msg" style={{ margin: 0 }}>{t("inst.off")}</p>}
        {s.anonymized_at ? <p className="note">{t("subs.anon.done", { date: f.dateTime(new Date(s.anonymized_at), { dateStyle: "long" }) })}</p> : edit ? (
          <>
            {notice && <p className={notice === "offered" ? "msg" : "msg err"} role={notice === "offered" ? "status" : "alert"}>{t(`subs.n.${notice}`, { email: s.email })}</p>}
            {planned && <p className="msg" role="status">{until ? t("subs.endsOn", { date: until }) : t("subs.endsSoon")}</p>}
            {s.status === "cancelled" ? (billed ? <p className="note">{t("subs.over")}</p> : !ended && <div><StatusBtn id={s.id} locale={locale} to="active" label={t("subs.reactivate")} /></div>) : confirm === "1" && !planned ? (
              <>
                <p><b>{later ? (until ? t("subs.askUntil", { date: until }) : t("subs.askLater")) : t("subs.askNow")}</b></p>
                <div className="row">
                  <StatusBtn id={s.id} locale={locale} to="cancelled" label={t("subs.confirmCancel")} cls="ghost danger" />
                  <Link className="ghost" href="?">{t("subs.dontCancel")}</Link>
                </div>
              </>
            ) : (
              <>
                <div className="row">
                  {s.status === "paused" && <StatusBtn id={s.id} locale={locale} to="active" label={t("subs.reactivate")} />}
                  {s.status === "active" && planned && <StatusBtn id={s.id} locale={locale} to="active" label={t("subs.undoCancel")} />}
                  {s.status === "active" && !planned && <StatusBtn id={s.id} locale={locale} to="paused" label={t("subs.pause")} />}
                  {!planned && <Link className="ghost danger" href="?confirm=1">{t("subs.cancel")}</Link>}
                </div>
                <p className="note">{t(s.status === "paused" ? "subs.pausedHelp" : planned ? "subs.undoHelp" : "subs.pauseHelp")}</p>
              </>
            )}
          </>
        ) : <p className="note">{t("subs.readonly")}</p>}
      </section>
      {licence && <LicenceCards org={{ ...s, org_name: s.org_name! }} i={licence} today={today} tenantId={tenant.id} locale={locale} edit={edit} />}
      {!s.anonymized_at && edit && (
        <div className="duo">
          {s.free ? (
            <section className="box">
              <h2>{t("free.name")}</h2>
              <p style={{ margin: 0 }}>{t(freeEnded ? "free.over" : "free.nobodyPays")}</p>
              <FreeUntilForm key={s.free_until ?? ""} id={s.id} until={s.free_until ?? ""} />
            </section>
          ) : <PayerCard subscriberId={s.id} tenantId={tenant.id} payerId={s.payer_id} name={name} org={org ? { siren: s.siren ?? "", vat_number: s.vat_number ?? "" } : null} locale={locale} />}
          <AddressCard subscriberId={s.id} tenantId={tenant.id} locale={locale} edit={edit} name={s.org_name ?? [s.first_name, s.last_name].filter(Boolean).join(" ")} />
        </div>
      )}
      {!s.anonymized_at && edit && <EInvoicesCard subscriberId={s.id} tenantId={tenant.id} tenantName={tenant.name} payerId={s.payer_id} org={org ? { name: s.org_name!, siren: s.siren } : null} locale={locale} />}
      <div className="duo">
        {(!org || !!pays?.length) && <section className="box">
          <h2>{t("subs.payments")}</h2>
          {pays?.length ? pays.map((p) => (
            <div key={p.id} className="row between li"><span>{f.dateTime(new Date(p.paid_at), { dateStyle: "medium" })}</span><span>{eur(p.amount_cents)}</span><span className={`tag ${p.status}`}>{t(`pay.${p.status}`)}</span></div>
          )) : <p className="note">{t("subs.noPayments")}</p>}
        </section>}
        {!s.anonymized_at && <section className="box">
          <h2>{t("subs.notes")}</h2>
          <form action={saveNote} className="stack">
            <input type="hidden" name="id" value={s.id} /><input type="hidden" name="locale" value={locale} />
            <label className="sr" htmlFor="note">{t("subs.notes")}</label>
            <textarea id="note" name="note" maxLength={1000} defaultValue={s.note ?? ""} readOnly={!edit} />
            <span className="note">{t("subs.notesHint")}</span>
            {edit && <div><button className="ghost" type="submit">{t("common.save")}</button></div>}
          </form>
        </section>}
      </div>
      {!s.anonymized_at && !org && <SubscriberActivity subscriberId={s.id} locale={locale} query={query} />}
      {!s.anonymized_at && canAnonymize(role) && <AnonymizeCard id={s.id} name={name} locale={locale} stripe={!!s.stripe_customer_id} active={s.status === "active"} />}
    </>
  );
}
