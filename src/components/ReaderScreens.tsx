import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { intlLocale, type Locale } from "@/i18n/routing";
import { cancelSubscription, changeCard, keepPlan, resumeSubscription, settle, switchPlan } from "@/lib/actions/reader";
import { PER } from "@/lib/offers";
import { paypalAutopayUrl } from "@/lib/paypal";
import type { ReaderInvoice, ReaderSub } from "@/lib/reader-account";
import type { NextOffer } from "@/lib/reader-plan";
import { Submit } from "@/components/Submit";

// Écrans de l'espace abonné, partagés par la vraie page et par la visite « Voir comme un lecteur » (/reader).
// `demo` : pendant la visite, chaque bouton devient un simple lien vers l'écran suivant. Aucune action n'est alors dans la page.
export type Demo = (to: Record<string, string>) => string;

const day = (locale: Locale, s: number) => new Intl.DateTimeFormat(intlLocale[locale], { dateStyle: "long", timeZone: "Europe/Paris" }).format(new Date(s * 1000));
const money = (locale: Locale, cents: number, currency = "eur") => new Intl.NumberFormat(intlLocale[locale], { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);

/** « Mensuel · 9,90 € / mois » */
export const planLabel = (t: Awaited<ReturnType<typeof getTranslations>>, locale: Locale, s: ReaderSub, name: string | null | undefined) =>
  [name ?? (s.interval ? t(`offer.${s.interval}`) : null), s.amountCents !== null ? `${money(locale, s.amountCents, s.currency)}${s.interval ? ` ${t(PER[s.interval])}` : ""}` : null].filter(Boolean).join(" · ");

type ActProps = { action: (fd: FormData) => Promise<void>; hidden: React.ReactNode; className: string; children: React.ReactNode; demo?: Demo; to: Record<string, string> };
function Act({ action, hidden, className, children, demo, to }: ActProps) {
  if (demo) return <Link className={className} href={demo(to)}>{children}</Link>;
  return <form action={action}>{hidden}<Submit className={className}>{children}</Submit></form>;
}

type SubCardProps = { s: ReaderSub; locale: Locale; home: string; plan: string; hidden: React.ReactNode; offer: NextOffer | null; demo?: Demo };

export async function SubCard({ s, locale, home, plan, hidden, offer, demo }: SubCardProps) {
  const t = await getTranslations({ locale });
  const date = s.until ? day(locale, s.until) : "";
  const planned = s.plannedCents === null ? null : money(locale, s.plannedCents, s.currency);
  const paypal = s.provider === "paypal", stancer = s.provider === "stancer";
  return (
    <section className="pub-card">
      <h2>{t("reader.subscription")}{plan && ` · ${plan}`}</h2>
      {planned && date && <p>{t(s.plannedTo === "year" ? "reader.switch.plannedYear" : "reader.switch.planned", { date, price: planned })}</p>}
      {s.awaiting && <p>{t("reader.switch.awaiting")}</p>}
      <p>{paypal && s.state === "late" ? t(s.settle ? "reader.paypal.cut" : "reader.paypal.late") : stancer && s.state === "late" ? t("reader.lateStancer") : s.state === "late" || s.state === "paused" || !date ? t(`reader.stateNoDate.${s.state}`) : t(`reader.state.${s.state}`, { date })}</p>
      {s.state === "ended" ? (
        <a className="pub-btn pub-auto" href={home}>{t("mail.ended.cta")}</a>
      ) : (
        <>
          <p className="s">
            {s.card
              ? t("reader.card", { brand: s.card.brand.charAt(0).toUpperCase() + s.card.brand.slice(1), last4: s.card.last4, exp: `${String(s.card.month).padStart(2, "0")}/${s.card.year}` })
              : t(paypal ? "reader.paypal.method" : stancer ? "reader.cardNone" : "reader.cardUnknown")}
          </p>
          <div className="pub-bar">
            {s.state === "ending" ? (
              s.resumable && <Act action={resumeSubscription} hidden={hidden} className="pub-btn pub-auto" demo={demo} to={{ n: "resumed" }}>{t("reader.resume")}</Act>
            ) : (
              <>
                {!paypal ? (
                  <Act action={changeCard} hidden={hidden} className="pub-btn pub-auto" demo={demo} to={{ n: "cardSaved" }}>{t(stancer && s.state === "late" ? "reader.payLate" : "reader.changeCard")}</Act>
                ) : (
                  <>
                    {s.settle && <Act action={settle} hidden={hidden} className="pub-btn pub-auto" demo={demo} to={{ n: "settled" }}>{t("reader.paypal.settle")}</Act>}
                    {demo ? (
                      <Link className="pub-btn pub-auto" href={demo({ n: "paypal" })}>{t("reader.paypal.manage")}</Link>
                    ) : (
                      <a className={s.settle ? "pub-link" : "pub-btn pub-auto"} href={paypalAutopayUrl()} target="_blank" rel="noopener noreferrer">{t("reader.paypal.manage")}</a>
                    )}
                  </>
                )}
                {offer && <a className="pub-link" href={demo ? demo({ view: "switch" }) : `?switch=${encodeURIComponent(s.id)}`}>{t(`reader.switch.${offer.kind}`)}</a>}
                {planned && !paypal && <Act action={keepPlan} hidden={hidden} className="pub-link" demo={demo} to={{ n: "resumed" }}>{t(s.plannedTo === "year" ? "reader.switch.undoYear" : "reader.switch.undo")}</Act>}
                <a className="pub-link" href={demo ? demo({ view: "cancel" }) : `?cancel=${encodeURIComponent(s.id)}`}>{t("reader.cancel")}</a>
              </>
            )}
          </div>
          {stancer && (s.state === "active" || s.state === "paused") && <p className="s">{t("reader.cardCheck")}</p>}
        </>
      )}
    </section>
  );
}

type RecapProps = { s: ReaderSub; locale: Locale; /** l'espace abonné, pour revenir */ home: string; plan: string; hidden: React.ReactNode; demo?: Demo };

/** Étape 2 de la résiliation : récapitulatif, puis un seul bouton */
export async function CancelRecap({ s, locale, brand, email, home, plan, hidden, demo }: RecapProps & { brand: string; email: string }) {
  const t = await getTranslations({ locale });
  return (
    <>
      <h1>{t("reader.cancelTitle")}</h1>
      <div className="pub-card pub-narrow">
        <dl className="pub-dl">
          <dt>{t("reader.subscription")}</dt><dd>{brand}{plan && ` · ${plan}`}</dd>
          <dt>{t("reader.email")}</dt><dd>{email}</dd>
          <dt>{t("reader.endDate")}</dt><dd>{s.until && !s.unpaid ? day(locale, s.until) : t("reader.endNow")}</dd>
        </dl>
        <p>{t(s.unpaid ? "reader.cancelNow" : "reader.cancelKeep")}{s.provider === "paypal" && ` ${t("reader.paypal.final")}`}</p>
        <Act action={cancelSubscription} hidden={hidden} className="pub-btn" demo={demo} to={{ state: "ending", n: "cancelled" }}>{t("reader.cancelConfirm")}</Act>
        <a className="pub-link" href={home}>{t("reader.cancelBack")}</a>
      </div>
    </>
  );
}

/** Changement de formule : montant exact et date, puis un seul bouton */
export async function SwitchRecap({ s, offer, recap, locale, home, plan, hidden, review, demo }: RecapProps & { offer: NextOffer; recap: { at: number; amountCents: number; next: number }; review?: boolean }) {
  const t = await getTranslations({ locale });
  const paypal = s.provider === "paypal";
  const later = s.provider !== "stripe" || offer.kind === "month"; // à la prochaine échéance, sinon tout de suite
  const amount = money(locale, recap.amountCents);
  const price = money(locale, offer.price_cents);
  return (
    <>
      <h1>{t(`reader.switch.${offer.kind}`)}</h1>
      {review && <p className="msg" role="alert">{t("reader.notice.review")}</p>}
      <div className="pub-card pub-narrow">
        <dl className="pub-dl">
          <dt>{t("reader.switch.from")}</dt><dd>{plan}</dd>
          <dt>{t("reader.switch.to")}</dt><dd>{offer.name ?? t(`offer.${offer.kind}`)} · {price} {t(PER[offer.kind])}</dd>
          <dt>{t(later ? "reader.switch.date" : "reader.switch.today")}</dt><dd>{later ? day(locale, s.until!) : amount}</dd>
          <dt>{t("reader.switch.next")}</dt><dd>{price} · {day(locale, recap.next)}</dd>
        </dl>
        <p>{t(paypal ? "reader.switch.paypalHelp" : later && offer.kind === "year" ? "reader.switch.yearLaterHelp" : `reader.switch.${offer.kind}Help`)}</p>
        <Act
          action={switchPlan}
          hidden={
            <>
              {hidden}
              <input type="hidden" name="offer" value={offer.id} />
              <input type="hidden" name="at" value={recap.at} />
              <input type="hidden" name="amount" value={recap.amountCents} />
            </>
          }
          className="pub-btn"
          demo={demo}
          to={later ? { state: "planned", n: s.provider === "stripe" ? "switchedMonth" : "switchPlanned" } : { offer: offer.id, n: "switchedYear" }}
        >
          {paypal ? t("reader.switch.paypalConfirm") : later && offer.kind === "year" ? t("reader.switch.yearLaterConfirm") : offer.kind === "year" ? t("reader.switch.yearConfirm", { amount }) : t("reader.switch.monthConfirm")}
        </Act>
        <a className="pub-link" href={home}>{t("reader.switch.back")}</a>
      </div>
    </>
  );
}

export async function ReaderInvoices({ list, locale, demo }: { list: ReaderInvoice[]; locale: Locale; demo?: Demo }) {
  const t = await getTranslations({ locale });
  if (!list.length) return null;
  return (
    <section className="pub-card">
      <h2>{t(list.some((i) => i.pdf || i.payUrl) ? "reader.invoices" : "reader.payments")}</h2>
      <ul className="pub-rows">
        {list.map((i) => {
          const url = i.paid ? i.pdf : i.payUrl;
          const label = t(i.paid ? "reader.download" : "reader.pay");
          return (
            <li key={i.id}>
              <span>{day(locale, i.date)}</span>
              <span>{money(locale, i.amountCents, i.currency)}</span>
              <span className={i.paid ? "s" : "pub-badge"}>{t(i.paid ? "reader.paid" : "reader.due")}</span>
              {url && (demo
                ? <Link className="pub-link" href={demo({ n: "invoice" })}>{label}</Link>
                : <a className="pub-link" href={url} target="_blank" rel="noopener noreferrer" aria-label={`${label}, ${day(locale, i.date)}`}>{label}</a>)}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
