import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { clientDue, clientStatus, eur, getClients, getInvites, isOnline, num, requireEditor } from "@/lib/editor";
import { getPricing } from "@/lib/pricing-server";
import { removeInvite } from "@/lib/actions/editor";
import { InviteClient } from "@/components/InviteClient";

export default async function Clients({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireEditor(locale);
  const [clients, invites, pricing] = await Promise.all([getClients(), getInvites(), getPricing()]);
  const sum = (f: (c: (typeof clients)[number]) => number) => clients.reduce((t, c) => t + f(c), 0);
  return (
    <>
      <InviteClient locale={locale} />
      <div className="kpis">
        <div className="kpi y"><span className="s" style={{ color: "var(--ink)" }}>À facturer ce mois-ci, hors options</span><b>{eur(sum((c) => clientDue(c, pricing)))}</b></div>
        <div className="kpi"><span className="s">Clients en ligne</span><b>{clients.filter(isOnline).length} sur {clients.length}</b></div>
        <div className="kpi"><span className="s">Abonnés actifs, tous clients</span><b>{num(sum((c) => c.active_count))}</b></div>
      </div>
      <section className="box">
        {clients.length + invites.length === 0 ? <p className="note">Aucun client pour l&apos;instant. Invite le premier.</p> : (
          <div style={{ overflowX: "auto", position: "relative" }}>
            <table className="clients">
              <thead><tr><th scope="col">Client</th><th scope="col">Où il en est</th><th scope="col" className="n">Abonnés actifs</th><th scope="col" className="n">À facturer</th><th scope="col"><span className="sr">Action</span></th></tr></thead>
              <tbody>
                {clients.map((c) => {
                  const s = clientStatus(c);
                  return (
                    <tr key={c.id}>
                      <th scope="row">{c.name}</th>
                      <td><span className={`tag ${s.tag}`}>{s.label}</span></td>
                      <td className="n">{num(c.active_count)}</td>
                      <td className="n"><b>{eur(clientDue(c, pricing))}</b></td>
                      <td className="n"><Link className="ghost" href={`/${locale}/admin/clients/${c.id}`} aria-label={`Ouvrir ${c.name}`}>Ouvrir</Link></td>
                    </tr>
                  );
                })}
                {invites.map((i) => (
                  <tr key={i.id}>
                    <th scope="row">{i.name}<br /><span className="s" style={{ fontWeight: 400 }}>{i.email}</span></th>
                    <td><span className="tag">Invité, compte à créer</span></td>
                    <td className="n">0</td>
                    <td className="n"><b>{eur(0)}</b></td>
                    <td className="n"><form action={removeInvite}><input type="hidden" name="locale" value={locale} /><input type="hidden" name="id" value={i.id} /><button className="ghost" type="submit" aria-label={`Retirer l'invitation de ${i.name}`}>Retirer</button></form></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
