import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { getDemos, type Demo } from "@/lib/demos";
import { requireEditor } from "@/lib/editor";
import { NewDemo } from "@/components/DemoForms";

// Lire le site du prospect puis ses couleurs prend parfois une quinzaine de secondes.
export const maxDuration = 30;

const day = (d: string) => new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "Europe/Paris" });
const opened = (d: Demo) => (d.opens === 0 || !d.last_open_at ? "Pas encore ouverte" : `Ouverte ${d.opens === 1 ? "une fois," : `${d.opens} fois, la dernière`} le ${day(d.last_open_at)}`);

export default async function DemosPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireEditor(locale);
  const demos = await getDemos();
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>Démos</h1>
        <p className="lead">Montre à un prospect le paywall sur son propre site, avec un simple lien.</p>
      </div>
      <NewDemo locale={locale} />
      {demos.length > 0 && (
        <section className="box">
          <h2>Tes démos en cours</h2>
          <div className="list">
            {demos.map((d) => (
              <Link key={d.id} className="li" href={`/${locale}/admin/demos/${d.id}`}>
                <span style={{ flex: "1 1 200px" }}><b>{d.name}</b><br /><span className="s">{new URL(d.page_url).hostname}</span></span>
                <span style={{ flex: "1 1 220px" }}><span className={`tag ${d.opens ? "active" : ""}`} style={{ whiteSpace: "normal" }}>{opened(d)}</span></span>
                <span className="s">Jusqu&apos;au {day(d.expires_at)}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
