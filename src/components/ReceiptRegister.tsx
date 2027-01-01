import { getTranslations } from "next-intl/server";
import { intlLocale, type Locale } from "@/i18n/routing";
import { euros } from "@/lib/offers";
import { receiptNumber } from "@/lib/receipt-rules";

export type RegisterRow = { id: string; year: number; seq: number; donor_name: string; amount_cents: number; issued_at: string; sent_at: string | null; cancelled_at: string | null; livemode: boolean };
export const REGISTER_COLUMNS = "id, year, seq, donor_name, amount_cents, issued_at, sent_at, cancelled_at, livemode";
export const REGISTER_SHOWN = 20;

/** Registre des reçus fiscaux : les derniers à l'écran, tous dans le fichier. */
export async function ReceiptRegister({ rows, locale }: { rows: RegisterRow[]; locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "receipt" });
  const day = new Intl.DateTimeFormat(intlLocale[locale], { dateStyle: "medium", timeZone: "Europe/Paris" });
  return (
    <div className="box">
      <h2>{t("register")}</h2>
      <p className="s">{t("registerHelp", { n: REGISTER_SHOWN })}</p>
      <div className="legal-table" tabIndex={0} role="group" aria-label={t("register")}>
        <table>
          <thead><tr><th>{t("csv.number")}</th><th>{t("csv.donor")}</th><th>{t("csv.amount")}</th><th>{t("csv.issued")}</th><th>{t("state")}</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><a href={`/api/donations/receipts/${r.id}`} aria-label={t("download", { number: receiptNumber(r) })}>{receiptNumber(r)}</a></td>
                <td>{r.donor_name}</td>
                <td>{euros(intlLocale[locale], r.amount_cents)}</td>
                <td>{day.format(new Date(r.issued_at))}</td>
                <td><span className={`tag ${r.cancelled_at ? "cancelled" : r.sent_at ? "active" : "pending"}`}>{t(r.cancelled_at ? "isCancelled" : r.sent_at ? "isSent" : "notSent")}</span>{!r.livemode && <> <span className="tag">{t("test")}</span></>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div><a className="btn" href={`/api/donations/receipts?l=${locale}`}>{t("export")}</a></div>
    </div>
  );
}
