import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { deletePass, invitePassMember, removePassMember, removePassReader, setPassState } from "@/lib/actions/editor-pass";
import { eur, getClients, num, requireEditor } from "@/lib/editor";
import { env } from "@/lib/env";
import { monthOf, parisDay } from "@/lib/options-rules";
import { getPasses, getPassMembers, getPassMonth, getPassReaders, type EditorPassMember } from "@/lib/pass";
import { CopyLink } from "@/components/CopyLink";
import { PassReaderForm, PassTermsForm } from "@/components/EditorPassForms";
import { Submit } from "@/components/Submit";

const day = (d: string) => new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "Europe/Paris" });
const plain = (v: number) => String(v).replace(".", ",");
const price = (cents: number) => (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100)).replace(".", ",");
const previous = (month: string) => { const [y, m] = month.split("-").map(Number); return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`; };

function status(m: EditorPassMember): { label: string; tag: string } {
  if (m.state === "left") return { label: "Parti", tag: "" };
  if (m.state === "declined") return { label: "A refusé", tag: "cancelled" };
  if (m.state === "invited") return { label: "Réponse attendue", tag: "pending" };
  if (m.state === "changed") return { label: "Nouvel accord attendu", tag: "pending" };
  return m.ends_on ? { label: `Part le ${day(m.ends_on)}`, tag: "pending" } : { label: "D'accord", tag: "active" };
}

export default async function PassPage({ params, searchParams }: { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ m?: string | string[] }> }) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  await requireEditor(locale);
  const p = (await getPasses()).find((x) => x.id === id);
  if (!p) notFound();
  const now = monthOf(parisDay());
  const month = (await searchParams).m === "last" ? previous(now) : now;
  const [members, readers, shares, clients] = await Promise.all([getPassMembers(id), getPassReaders(id), getPassMonth(id, month), getClients()]);
  // Peuvent être invités : ceux qui ne l'ont jamais été, ont refusé ou sont partis
  const free = clients.filter((c) => !members.some((m) => m.tenant_id === c.id && m.state !== "declined" && m.state !== "left"));
  const url = `${env().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")}/fr/pass/${id}`;
  const testing = p.state === "test";
  const hidden = <><input type="hidden" name="locale" value={locale} /><input type="hidden" name="id" value={id} /></>;
  const total = (k: "gross_cents" | "vat_cents" | "commission_cents" | "due_cents") => eur(shares.reduce((s, x) => s + x[k], 0) / 100);
  const monthName = new Date(`${month}T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  return (
    <>
      <div className="row">
        <Link className="ghost" href={`/${locale}/admin/pass`}>← Tous les pass</Link>
        <h1 style={{ fontSize: "clamp(24px,3vw,32px)", overflowWrap: "anywhere" }}>{p.name}</h1>
        <span className={`tag ${testing ? "active" : ""}`}>{testing ? "En essai" : "Brouillon"}</span>
      </div>
      <p className="msg">En préparation : aucun lecteur ne peut l&apos;acheter, et aucun argent ne circule. Les montants sont des calculs.</p>
      <div className="cols">
        <div className="main">
          <section className="box">
            <h2>Les médias</h2>
            {members.length === 0 && <p className="note">Personne pour l&apos;instant. Un média invité lit les règles dans son espace, et rien ne se passe sans l&apos;accord de son propriétaire.</p>}
            <div className="list">
              {members.map((m) => {
                const s = status(m);
                return (
                  <div className="li" key={m.tenant_id}>
                    <span style={{ flex: "1 1 200px", overflowWrap: "anywhere" }}><b>{m.name}</b>{m.site_url && <><br /><span className="s">{m.site_url}</span></>}</span>
                    <span className={`tag ${s.tag}`}>{s.label}</span>
                    {!m.ends_on && m.state !== "declined" && (
                      <form action={removePassMember}>{hidden}<input type="hidden" name="tenant" value={m.tenant_id} /><Submit className="ghost danger" aria-label={`Retirer ${m.name}`}>{m.state === "invited" ? "Retirer" : "Retirer en fin de mois"}</Submit></form>
                    )}
                  </div>
                );
              })}
            </div>
            {free.length > 0 && (
              <form action={invitePassMember} className="pv-form">
                {hidden}
                <label className="f">Inviter un client<select name="tenant" required defaultValue=""><option value="" disabled>Choisir…</option>{free.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
                <Submit>Inviter</Submit>
              </form>
            )}
          </section>
          <section className="box" id="shares">
            <div className="row between">
              <h2>Les parts, {monthName}</h2>
              <nav className="chips" aria-label="Mois">
                <Link className="chip" href={`/${locale}/admin/pass/${id}#shares`} aria-current={month === now ? "true" : undefined}>Ce mois-ci</Link>
                <Link className="chip" href={`/${locale}/admin/pass/${id}?m=last#shares`} aria-current={month !== now ? "true" : undefined}>Mois dernier</Link>
              </nav>
            </div>
            {shares.length === 0 ? <p className="note">{month === now ? "Rien à partager : il faut au moins un média d'accord et un lecteur d'essai." : "Aucun compte arrêté pour ce mois."}</p> : (
              <>
                <div style={{ overflowX: "auto", position: "relative" }}>
                  <table className="clients">
                    <thead><tr><th scope="col">Média</th><th scope="col" className="n">Média HT</th><th scope="col" className="n">Lu par</th><th scope="col" className="n">Jours lus</th><th scope="col" className="n">Part TTC</th><th scope="col" className="n">TVA</th><th scope="col" className="n">Klubo HT</th></tr></thead>
                    <tbody>
                      {shares.map((s) => <tr key={s.name}><th scope="row">{s.name}</th><td className="n"><b>{eur(s.due_cents / 100)}</b></td><td className="n">{num(s.readers)} sur {num(s.pass_readers)}</td><td className="n">{num(s.days)}</td><td className="n">{eur(s.gross_cents / 100)}</td><td className="n">{eur(s.vat_cents / 100)}</td><td className="n">{eur(s.commission_cents / 100)}</td></tr>)}
                      <tr><th scope="row">Total</th><td className="n"><b>{total("due_cents")}</b></td><td /><td /><td className="n">{total("gross_cents")}</td><td className="n">{total("vat_cents")}</td><td className="n">{total("commission_cents")}</td></tr>
                    </tbody>
                  </table>
                </div>
                <p className="hint">{month === now ? "Mois en cours : les montants bougent à chaque lecture." : "Mois arrêté : ces montants ne bougent plus."} Les frais bancaires ne sont pas comptés.</p>
              </>
            )}
          </section>
          <section className="box">
            <h2>Les règles</h2>
            <PassTermsForm key={`${p.name}${p.price_cents}-${p.commission_bps}-${p.equal_percent}`} locale={locale} agreed={p.accepted > 0} pass={{ id, name: p.name, price: price(p.price_cents), commission: plain(p.commission_bps / 100), equal: String(p.equal_percent) }} />
          </section>
        </div>
        <div className="side">
          <section className="box" style={{ background: "var(--cream)" }}>
            <h2>L&apos;essai</h2>
            <p className="hint">{testing ? "Seuls les lecteurs d'essai ci-dessous peuvent se connecter avec ce lien." : "Le pass est fermé. Ouvre l'essai pour que tes lecteurs d'essai puissent se connecter."}</p>
            {testing && <><code className="link">{url}</code><CopyLink url={url} label="Copier le lien" done="Copié ✓" /></>}
            <div className="list">
              {readers.map((r) => (
                <div className="li" key={r.id}>
                  <span style={{ flex: "1 1 140px", overflowWrap: "anywhere" }}>{r.email}</span>
                  <form action={removePassReader}>{hidden}<input type="hidden" name="reader" value={r.id} /><Submit className="ghost danger" aria-label={`Retirer ${r.email}`}>Retirer</Submit></form>
                </div>
              ))}
            </div>
            <PassReaderForm key={readers.length} locale={locale} id={id} />
            <form action={setPassState}>{hidden}<input type="hidden" name="state" value={testing ? "draft" : "test"} /><Submit className={testing ? "ghost danger" : "btn"}>{testing ? "Fermer l'essai" : "Ouvrir l'essai"}</Submit></form>
          </section>
          {!testing && <form action={deletePass}>{hidden}<Submit className="ghost danger">Supprimer le pass</Submit></form>}
        </div>
      </div>
    </>
  );
}
