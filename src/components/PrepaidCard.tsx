import { getFormatter, getTranslations } from "next-intl/server";
import { intlLocale, type Locale } from "@/i18n/routing";
import { Submit } from "@/components/Submit";
import { continueSubscription } from "@/lib/actions/prepaid";
import { euros, PER } from "@/lib/offers";
import type { Site } from "@/lib/paywall";
import { prepaid } from "@/lib/prepaid";
import type { Reader } from "@/lib/reader-account";

/** Espace abonné d'une personne reprise d'un autre outil : jusqu'à quand elle a payé, et comment continuer sans payer deux fois. */
export async function PrepaidCard({ site, reader, locale, home, hidden }: { site: Site; reader: Reader; locale: Locale; home: string; hidden: React.ReactNode }) {
  const t = await getTranslations({ locale });
  const f = await getFormatter({ locale });
  const day = (d: Date) => f.dateTime(d, { dateStyle: "long", timeZone: "Europe/Paris" });
  if (reader.status === "cancelled") {
    return (
      <div className="pub-card">
        <strong>{t("reader.manual.cancelled")}</strong>
        <p>{t("reader.prepaid.over")}</p>
        <div><a className="pub-btn pub-auto" href={home}>{t("reader.prepaid.again")}</a></div>
      </div>
    );
  }
  if (!reader.paidUntil) {
    return <div className="pub-card"><strong>{t("reader.manual.active")}</strong><p>{t("reader.manualHelp", { brand: site.name })}</p></div>;
  }
  const until = day(new Date(reader.paidUntil));
  const next = await prepaid(site, reader).catch((e) => {
    console.error("prepaid: read failed", e instanceof Error ? e.message : "unknown");
    return null;
  });
  return (
    <div className="pub-card">
      <strong>{t("reader.prepaid.title", { date: until })}</strong>
      {next ? (
        <>
          <p>{t("reader.prepaid.lead", { brand: site.name })}</p>
          {next.offers.map((o) => (
            <form key={o.id} action={continueSubscription}>
              {hidden}<input type="hidden" name="offer" value={o.id} />
              <Submit className="pub-btn pub-auto">{t("reader.prepaid.go", { plan: o.name ?? t(`offer.${o.kind}`), price: euros(intlLocale[locale], o.price_cents), per: t(PER[o.kind]) })}</Submit>
            </form>
          ))}
          <p className="note">{t("reader.prepaid.note", { date: day(next.firstPayment) })}</p>
        </>
      ) : <p>{t("reader.prepaid.later", { brand: site.name })}</p>}
    </div>
  );
}
