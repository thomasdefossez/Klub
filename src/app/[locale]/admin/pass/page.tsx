import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { eur, requireEditor } from "@/lib/editor";
import { getPasses, type EditorPass } from "@/lib/pass";
import { PassTermsForm } from "@/components/EditorPassForms";

const many = (n: number, one: string, more: string) => `${n} ${n > 1 ? more : one}`;
const info = (p: EditorPass) => [many(p.accepted, "média d'accord", "médias d'accord"), ...(p.invited ? [many(p.invited, "réponse attendue", "réponses attendues")] : []), many(p.readers, "lecteur d'essai", "lecteurs d'essai")].join(", ");

export default async function PassesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireEditor(locale);
  const passes = await getPasses();
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>Pass</h1>
        <p className="lead">Un seul abonnement pour plusieurs médias indépendants. Klubo calcule la part de chacun.</p>
      </div>
      <p className="msg">En préparation : aucun lecteur ne peut l&apos;acheter, et aucun argent ne circule. Les montants sont des calculs.</p>
      <div className="cols">
        <div className="main">
          <section className="box">
            <h2>Tes pass</h2>
            {passes.length === 0 && <p className="note">Aucun pass pour l&apos;instant. Crée le premier : tu inviteras ensuite les médias.</p>}
            <div className="list">
              {passes.map((p) => (
                <Link key={p.id} className="li" href={`/${locale}/admin/pass/${p.id}`}>
                  <span style={{ flex: "1 1 220px" }}><b>{p.name}</b><br /><span className="s">{info(p)}</span></span>
                  <span className="s">{eur(p.price_cents / 100)} par mois</span>
                  <span className={`tag ${p.state === "test" ? "active" : ""}`}>{p.state === "test" ? "En essai" : "Brouillon"}</span>
                </Link>
              ))}
            </div>
          </section>
        </div>
        <div className="side">
          <section className="box"><h2>Nouveau pass</h2><PassTermsForm locale={locale} /></section>
        </div>
      </div>
    </>
  );
}
