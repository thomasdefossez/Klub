import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { getCarriers } from "@/lib/delivery";
import { hasOption } from "@/lib/options";
import { parisDay } from "@/lib/options-rules";
import { sentState, type SentState } from "@/lib/print-rules";
import { createClient } from "@/lib/supabase/server";

const FIRST = 6;
const MAX = 400; // un quotidien sur douze mois, durée de conservation des exemplaires
const TAG: Record<SentState, string> = { planned: "", sent: "active", returned: "failed", missed: "failed", reported: "pending", resent: "active", closed: "" };
type Line = {
  id: string; mailing_id: string; line1: string; postcode: string; city: string; sector_id: string | null;
  returned_at: string | null; reported_at: string | null; resent: boolean | null; missed_at: string | null;
  mailings: { title: string; ship_on: string }; mailing_rounds: { carrier_id: string } | null;
};

/** Numéros envoyés à cet abonné, sur sa fiche. Noms et adresses : gestionnaires seulement, comme la base. Rien sans l'option ni le papier. */
export async function SentCopies({ subscriberId, tenantId, locale, paper }: { subscriberId: string; tenantId: string; locale: Locale; /** sa formule comprend le papier */ paper: boolean }) {
  const supabase = await createClient();
  const [open, { data, error }] = await Promise.all([hasOption(tenantId, "print"), supabase.from("mailing_lines")
    .select("id, mailing_id, line1, postcode, city, sector_id, returned_at, reported_at, resent, missed_at, mailings!inner(title, ship_on), mailing_rounds(carrier_id)")
    .eq("subscriber_id", subscriberId).eq("tenant_id", tenantId).order("mailings(ship_on)", { ascending: false }).order("id").limit(MAX)]);
  if (!open) return null;
  if (error) throw new Error(`sent copies: ${error.code}`);
  const lines = data as unknown as Line[];
  if (!paper && !lines.length) return null;
  const [t, f, all] = await Promise.all([getTranslations({ locale, namespace: "sent" }), getFormatter({ locale }), lines.some((l) => l.sector_id) ? getCarriers(tenantId) : []]);
  const carriers = new Map(all.map((c) => [c.id, c.name]));
  const today = parisDay();
  const row = (l: Line) => {
    const state = sentState({ ...l, ship_on: l.mailings.ship_on }, today);
    const carrier = l.mailing_rounds && carriers.get(l.mailing_rounds.carrier_id);
    return (
      <div className="li" key={l.id}>
        <span className="ship-who">
          <Link href={`/${locale}/app/mailings/${l.mailing_id}`}><b>{l.mailings.title}</b></Link> · {f.dateTime(new Date(`${l.mailings.ship_on}T12:00:00Z`), { dateStyle: "long", timeZone: "UTC" })}
          <br /><span className="s">{!l.sector_id ? t("post") : carrier ? t("carrier", { name: carrier }) : t("carried")} · {l.line1}, {l.postcode} {l.city}</span>
        </span>
        <span className={`tag ${TAG[state]}`}>{t(`state.${state}`)}</span>
      </div>
    );
  };
  return (
    <section className="box" id="sent">
      <h2>{t("title")}</h2>
      {lines.length ? (
        <>
          <div className="list">{lines.slice(0, FIRST).map(row)}</div>
          {lines.length > FIRST && <details><summary>{t("more", { n: lines.length - FIRST })}</summary><div className="list" style={{ marginTop: 10 }}>{lines.slice(FIRST).map(row)}</div></details>}
          <p className="note" style={{ margin: 0 }}>{t("kept")}</p>
        </>
      ) : <p className="note" style={{ margin: 0 }}>{t("none")}</p>}
    </section>
  );
}
