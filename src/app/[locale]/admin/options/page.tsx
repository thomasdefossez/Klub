import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { eur, getEditorOptions, requireEditor, type EditorOption } from "@/lib/editor";
import { OptionForm } from "@/components/OptionForm";

const amount = (cents: number) => (cents / 100).toLocaleString("fr-FR", { useGrouping: false, minimumFractionDigits: cents % 100 ? 2 : 0 });

function info(o: EditorOption) {
  if (!o.available) return "Pas encore développée : tes médias verront « Bientôt », sans pouvoir payer.";
  const parts = [];
  if (o.sold) parts.push(`${o.sold} ${o.sold > 1 ? "médias l'ont prise" : "média l'a prise"}`);
  if (o.ending) parts.push(`${o.ending} ${o.ending > 1 ? "s'arrêtent" : "s'arrête"} en fin de mois`);
  if (o.next_price_cents !== null) parts.push(`${eur(o.next_price_cents / 100)} à partir du mois prochain`);
  return parts.length ? parts.join(", ") + "." : "Prête à vendre.";
}

export default async function OptionsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireEditor(locale);
  const [t, options] = await Promise.all([getTranslations({ locale: "fr", namespace: "opt" }), getEditorOptions()]);
  const monthly = options.filter((o) => o.mode !== "incl" && o.billing === "month");
  const income = monthly.reduce((sum, o) => sum + o.sold * (o.price_cents ?? 0), 0);
  const sold = monthly.reduce((sum, o) => sum + o.sold, 0);
  return (
    <>
      <div className="row between" style={{ alignItems: "stretch" }}>
        <div style={{ flex: "999 1 480px", alignSelf: "center" }}>
          <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>Tes options</h1>
          <p className="lead">Choisis ce qui se paie et à quel prix. Tes médias les activent eux-mêmes dans « Mon compte ».</p>
        </div>
        <section className="box" style={{ background: "var(--cream)", gap: 6, flex: "1 1 320px" }}>
          <h2>Tes options te rapportent</h2>
          <span className="price" style={{ fontSize: 34 }}>{eur(income / 100)}</span>
          <span>HT par mois, avec {sold} {sold > 1 ? "options vendues" : "option vendue"}</span>
        </section>
      </div>
      <section className="box" style={{ gap: 0 }}>
        <h2 style={{ marginBottom: 14 }}>Le catalogue</h2>
        {options.map((o) => (
          <OptionForm key={`${o.key}-${o.mode}-${o.price_cents}-${o.next_price_cents}`} locale={locale} id={o.key} name={t(`n.${o.key}`)} desc={t(`d.${o.key}`)} mode={o.mode} once={o.billing === "once"} info={info(o)}
            price={o.next_price_cents !== null ? amount(o.next_price_cents) : o.price_cents !== null ? amount(o.price_cents) : ""} />
        ))}
      </section>
      <p className="note">Si un média paie déjà une option, son nouveau prix s&apos;applique le 1er du mois suivant. Une option comprise qui devient payante reste offerte à tes médias actuels.</p>
    </>
  );
}
