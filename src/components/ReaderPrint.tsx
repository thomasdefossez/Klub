import { getTranslations } from "next-intl/server";
import { intlLocale, type Locale } from "@/i18n/routing";
import { AcceptProposal, PauseForm, ReaderAddressForm, ReportButton, ResumeButton } from "@/components/ReaderPrintForms";
import { parisDay } from "@/lib/options-rules";
import type { Site } from "@/lib/paywall";
import { addDays, copyState } from "@/lib/print-rules";
import type { Reader } from "@/lib/reader-account";
import { loadPrint, type ReaderPrintData } from "@/lib/reader-print";

/** Édition papier dans l'espace abonné : où elle part, vacances, derniers numéros. Rien si la formule n'en comprend pas. */
export async function ReaderPrint({ site, reader, locale }: { site: Site; reader: Reader; locale: Locale }) {
  let p;
  try {
    p = await loadPrint(site.tenantId, reader.id);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "reader print"); // le reste de l'espace abonné continue de marcher
    return null;
  }
  return p && <PrintCard site={site} p={p} locale={locale} />;
}

export async function PrintCard({ site, p, locale }: { site: Pick<Site, "name" | "slug">; p: ReaderPrintData; locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "reader.print" });
  const today = parisDay();
  const day = (d: string) => new Intl.DateTimeFormat(intlLocale[locale], { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
  const a = p.address;
  const std = a?.status === "ok" && a.std_line1;
  const proposal = a?.status === "review" && a.reason !== "returned" && a.std_line1 ? `${a.std_line1}, ${a.std_postcode} ${a.std_city}` : null;
  const country = a && a.country !== "FR" ? new Intl.DisplayNames([locale], { type: "region" }).of(a.country) : null;
  return (
    <section className="pub-card">
      <h2>{t("title")}</h2>
      {a ? (
        <p>
          {a.recipient || p.name}<br />{std ? a.std_line1 : a.line1}{a.line2 && <><br />{a.line2}</>}<br />
          {std ? `${a.std_postcode} ${a.std_city}` : `${a.postcode} ${a.city}`}{country && <><br />{country}</>}
        </p>
      ) : <p className="msg">{t("noAddress")}</p>}
      {a && (a.status === "review" || a.status === "not_found") && <p className="msg">{a.reason === "returned" ? t("returned") : proposal ? t("proposal", { address: proposal }) : t("unknown", { brand: site.name })}</p>}
      {proposal && <AcceptProposal slug={site.slug} seen={a!.std_line1!} />}
      <ReaderAddressForm key={JSON.stringify(a)} slug={site.slug} address={a} name={p.name} />
      <div className="pub-print">
        <h3>{t("pauseTitle")}</h3>
        <p>{p.pause ? t("paused", { from: day(p.pause.from), until: day(p.pause.until) }) : t("pauseLead")}</p>
        {p.pause && <ResumeButton slug={site.slug} />}
        <PauseForm key={p.pause?.until ?? ""} slug={site.slug} today={today} max={addDays(today, 183)} pause={p.pause} />
      </div>
      {p.copies.length > 0 && (
        <div className="pub-print">
          <h3>{t("copies")}</h3>
          <ul className="pub-rows pub-copies">
            {p.copies.map((c) => {
              const state = copyState(c, today);
              return (
                <li key={c.id}>
                  <span><b>{c.title}</b><br /><span className="s">{t(state === "planned" ? "planned" : "sentOn", { date: day(c.ship_on) })}</span></span>
                  {state === "canReport" ? <ReportButton slug={site.slug} id={c.id} title={c.title} /> : state !== "sent" && state !== "planned" && <span className="s">{t(`state.${state}`)}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
