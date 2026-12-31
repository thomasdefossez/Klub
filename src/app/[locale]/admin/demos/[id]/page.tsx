import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { demoUrl, getDemos } from "@/lib/demos";
import { requireEditor } from "@/lib/editor";
import { removeDemo } from "@/lib/actions/demos";
import { DemoFrame } from "@/components/DemoFrame";
import { DemoStyle, ShareDemo } from "@/components/DemoForms";

const when = (d: string) => new Date(d).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris" });

export default async function DemoSheet({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  await requireEditor(locale);
  const d = (await getDemos()).find((x) => x.id === id);
  if (!d) notFound();
  const url = demoUrl(d);
  const version = `${d.primary_color}${d.accent_color}${d.show_logo}${d.name}`;
  return (
    <>
      <div className="row">
        <Link className="ghost" href={`/${locale}/admin/demos`}>← Toutes les démos</Link>
        <h1 style={{ fontSize: "clamp(24px,3vw,32px)", overflowWrap: "anywhere" }}>{d.name}</h1>
      </div>
      <div className="cols">
        <div className="side">
          <section className="box" style={{ background: "var(--cream)" }}>
            <h2>Le lien à envoyer</h2>
            <code className="link">{url}</code>
            <ShareDemo url={url} title={`${d.name} avec son paywall`} />
            <span className="note">Toute personne qui a ce lien voit la démo, sans compte, jusqu&apos;au {when(d.expires_at)}.</span>
            <b>{d.opens && d.last_open_at ? `Ouverte ${d.opens === 1 ? "une fois," : `${d.opens} fois, la dernière`} le ${when(d.last_open_at)}` : "Pas encore ouverte"}</b>
          </section>
          <DemoStyle key={version} locale={locale} demo={{ id: d.id, name: d.name, primary: d.primary_color, accent: d.accent_color, logo: d.show_logo, hasLogo: !!d.logo_url }} />
          <form action={removeDemo}>
            <input type="hidden" name="locale" value={locale} /><input type="hidden" name="id" value={d.id} />
            <button className="ghost danger" type="submit">Supprimer la démo</button>
          </form>
        </div>
        <div className="main">
          <section className="box">
            <h2>Ce que verra ton prospect</h2>
            <span className="s" style={{ overflowWrap: "anywhere" }}>{d.page_url}</span>
            <DemoFrame id={d.id} lang={d.locale} version={version} failed="Klubo n'a pas trouvé le texte de l'article sur cette page. Supprime cette démo et recommence avec l'adresse d'un autre article." />
          </section>
        </div>
      </div>
    </>
  );
}
