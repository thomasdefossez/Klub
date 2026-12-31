import { getTranslations } from "next-intl/server";
import { eur, getClientOptions, getEditorOptions } from "@/lib/editor";
import { ClientOptionForm } from "@/components/OptionForm";

const INVOICE = { draft: ["En préparation", ""], open: ["Impayée", "failed"], paid: ["Payée", "active"], no_method: ["Moyen de paiement manquant", "failed"], void: ["Annulée", ""] } as const;

/** Fiche client de l'éditeur : options payantes, moyen de paiement et factures Klubo. */
export async function ClientOptions({ id, locale }: { id: string; locale: string }) {
  const [t, catalog, mine] = await Promise.all([getTranslations({ locale: "fr", namespace: "opt" }), getEditorOptions(), getClientOptions(id)]);
  const forSale = catalog.filter((o) => o.mode === "paid" && o.available && o.price_cents !== null);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="box">
        <h2>Ses options payantes</h2>
        {forSale.length === 0 && <p className="note" style={{ margin: 0 }}>Aucune option en vente. Règle-les dans l&apos;onglet Options.</p>}
        {forSale.map((o) => {
          const state = mine.options[o.key] ?? "no";
          return <ClientOptionForm key={`${o.key}-${state}`} locale={locale} client={id} id={o.key} name={t(`n.${o.key}`)} once={o.billing === "once"} state={state} price={`${eur(o.price_cents! / 100)} HT${o.billing === "once" ? ", une fois" : " / mois"}`} />;
        })}
      </section>
      <section className="box">
        <h2>Ses factures Klubo</h2>
        <div className="row between"><span>Raison sociale</span><b>{mine.legal_name ?? "Pas indiquée"}</b></div>
        <div className="row between"><span>SIREN</span><b>{mine.siren ?? "Pas indiqué"}</b></div>
        <div className="row between"><span>Numéro de TVA</span><b>{mine.vat_number ?? "Pas indiqué"}</b></div>
        <div className="row between"><span>Moyen de paiement</span><b>{mine.method ?? "Aucun"}</b></div>
        {mine.charges.map((c, i) => <div className="tier" key={i}><span>{t(`n.${c.key}`)}{c.kind === "prorata" ? ", reste du mois" : ""}, à la prochaine facture</span><b>{eur(c.cents / 100)}</b></div>)}
        {mine.invoices.map((i) => (
          <div className="tier" key={i.id} style={{ alignItems: "center" }}>
            <span>{new Date(`${i.month}T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" })}{i.test ? " (test)" : ""}</span>
            <span className="row" style={{ gap: 8 }}><b>{eur(i.cents / 100)}</b><span className={`tag ${INVOICE[i.status][1]}`}>{INVOICE[i.status][0]}</span></span>
          </div>
        ))}
        {mine.invoices.length === 0 && <span className="note">Pas encore de facture. La première part le 1er du mois.</span>}
      </section>
    </div>
  );
}
