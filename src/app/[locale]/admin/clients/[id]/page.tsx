import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { clientDue, clientStatus, eur, getClientDetail, getClients, isOnline, num, requireEditor } from "@/lib/editor";
import type { ApiEndpoint } from "@/lib/api-usage";
import { costLines } from "@/lib/pricing";
import { getPricing } from "@/lib/pricing-server";
import { ClientAssistantCard } from "@/components/ClientAssistantCard";
import { ClientOptions } from "@/components/ClientOptions";
import { SuspendClient } from "@/components/SuspendClient";

const API_LABELS: [ApiEndpoint, string][] = [
  ["access", "Accès vérifiés par son serveur"],
  ["config", "Chargements du paywall"],
  ["me", "Lecteurs vérifiés sur ses pages"],
  ["code", "Codes de connexion demandés"],
  ["verify", "Codes de connexion saisis"],
];
const ROLES = { owner: "Propriétaire", admin: "Administrateur", manager: "Gestion des abonnés", viewer: "Lecture seule" };

export default async function ClientPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  await requireEditor(locale);
  const [clients, pricing] = await Promise.all([getClients(), getPricing()]);
  const c = clients.find((x) => x.id === id);
  if (!c) notFound();
  const d = await getClientDetail(c.id);
  const s = clientStatus(c);
  const left = pricing.free - c.active_count;
  const options: [string, boolean | "pending"][] = [
    ["Logo sur sa page", d.logo],
    ["Adresse web personnalisée", d.domain === "pending" ? "pending" : d.domain === "on"],
    ["Paywall (clé secrète créée)", d.paywall],
    ["Relances de paiement", d.reminders],
  ];
  const steps: [string, boolean][] = [
    ["Compte créé", true],
    ["Paiements connectés", c.stripe_ok],
    ["Offres et prix choisis", c.offers_ok],
    ["Page à ses couleurs", c.brand_ok],
    ["Page ouverte aux abonnements", isOnline(c)],
  ];
  return (
    <>
      <div className="row">
        <Link className="ghost" href={`/${locale}/admin`}>← Tous les clients</Link>
        <h1 style={{ fontSize: "clamp(24px,3vw,32px)" }}>{c.name}</h1>
        <span className={`tag ${s.tag}`}>{s.label}</span>
      </div>
      <div className="cols">
        <div className="main">
          <ClientOptions id={c.id} locale={locale} />
          <section className="box">
            <h2>Ses appels API, 30 derniers jours</h2>
            {API_LABELS.map(([key, name]) => (
              <div className="row between" key={key}><span>{name}</span><b>{num(d.api[key] ?? 0)}</b></div>
            ))}
            <span className="note">{d.api_last ? `Dernier appel le ${new Date(d.api_last).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris" })}.` : "Aucun appel compté pour l'instant."}</span>
          </section>
          <ClientAssistantCard id={c.id} locale={locale} />
          <SuspendClient id={c.id} name={c.name} locale={locale} suspended={!!c.suspended_at} />
        </div>
        <div className="side">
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
            <span className="note">Montant calculé sur les abonnés actifs aujourd&apos;hui, hors options.</span>
          </section>
          <section className="box">
            <h2>Avant de devenir payant</h2>
            <div className="row between">
              <span><b className="price" style={{ fontSize: 36 }}>{num(c.active_count)}</b> {`abonnés actifs sur ${num(pricing.free)} gratuits`}</span>
              <span className={`tag ${left >= 0 ? "" : "active"}`}>{left >= 0 ? "Gratuit" : "Payant"}</span>
            </div>
            <div className="gauge" aria-hidden="true"><i style={{ width: `${pricing.free > 0 ? Math.min(100, (c.active_count / pricing.free) * 100) : 100}%` }} /></div>
            <span className="note">{left >= 0 ? `Il devient payant au ${num(pricing.free + 1)}e abonné actif : encore ${num(left + 1)}.` : "Il a dépassé le seuil gratuit."}</span>
          </section>
          <section className="box">
            <h2>Sa mise en ligne</h2>
            {steps.map(([name, done]) => (
              <div className="row between" key={name}><span>{name}</span><span className={`tag ${done ? "active" : ""}`}>{done ? "Fait" : "À faire"}</span></div>
            ))}
          </section>
          <section className="box">
            <h2>Ses réglages</h2>
            {options.map(([name, on]) => (
              <div className="row between" key={name}><span>{name}</span><span className={`tag ${on === "pending" ? "pending" : on ? "active" : ""}`}>{on === "pending" ? "En attente du DNS" : on ? "Oui" : "Non"}</span></div>
            ))}
          </section>
          <section className="box">
            <h2>Son équipe</h2>
            {d.team.map((m) => (
              <div className="row between" key={m.id}><span style={{ overflowWrap: "anywhere" }}><b>{m.name || m.email}</b>{m.name && <><br /><span className="s">{m.email}</span></>}</span><span className="tag">{ROLES[m.role]}</span></div>
            ))}
          </section>
        </div>
      </div>
      <p className="note">Tu vois les chiffres et l&apos;équipe de ce client, jamais les noms ni les e-mails de ses abonnés.</p>
    </>
  );
}
