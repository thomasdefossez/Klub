import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { clientDue, clientStatus, eur, getClients, isOnline, num, requireEditor } from "@/lib/editor";
import { costLines } from "@/lib/pricing";
import { getPricing } from "@/lib/pricing-server";
import { SuspendClient } from "@/components/SuspendClient";

export default async function ClientPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  await requireEditor(locale);
  const [clients, pricing] = await Promise.all([getClients(), getPricing()]);
  const c = clients.find((x) => x.id === id);
  if (!c) notFound();
  const s = clientStatus(c);
  const steps: [string, boolean][] = [
    ["Compte créé", true],
    ["Paiements Stripe connectés", c.stripe_ok],
    ["Offres et prix choisis", c.offers_ok],
    ["Page à ses couleurs", c.brand_ok],
    ["Page ouverte aux abonnements", isOnline(c)],
  ];
  return (
    <>
      <div className="row">
        <Link className="ghost" href={`/${locale}/admin`}>Retour</Link>
        <h1 style={{ fontSize: "clamp(24px,3vw,32px)" }}>{c.name}</h1>
        <span className={`tag ${s.tag}`}>{s.label}</span>
      </div>
      <div className="duo">
        <section className="box">
          <h2>Sa mise en ligne</h2>
          {steps.map(([name, done]) => (
            <div className="row between" key={name}><span>{name}</span><span className={`tag ${done ? "active" : ""}`}>{done ? "Fait" : "À faire"}</span></div>
          ))}
        </section>
        <section className="box">
          <h2>Ce qu&apos;il te doit ce mois-ci</h2>
          <span className="price" style={{ fontSize: 36 }}>{eur(clientDue(c, pricing))}</span>
          <div className="stack" style={{ gap: 8 }}>
            {c.suspended_at ? <div className="tier"><span>Compte suspendu, rien à facturer</span><b>{eur(0)}</b></div> : (
              <>
                <div className="tier"><span>{num(Math.min(c.active_count, pricing.free))} abonnés gratuits</span><b>{eur(0)}</b></div>
                {costLines(c.active_count, pricing).map((l) => (
                  <div className="tier" key={l.rate + "-" + l.quantity}><span>{num(l.quantity)} abonnés à {eur(l.rate, 3)}</span><b>{eur(l.amount)}</b></div>
                ))}
              </>
            )}
          </div>
          <span className="note">Montant calculé sur les abonnés actifs aujourd&apos;hui.</span>
        </section>
      </div>
      <SuspendClient id={c.id} name={c.name} locale={locale} suspended={!!c.suspended_at} />
      <p className="note">Tu vois les chiffres de ce client, jamais les noms ni les e-mails de ses abonnés.</p>
    </>
  );
}
