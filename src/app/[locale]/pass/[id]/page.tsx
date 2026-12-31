import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { passLogin, passLogout, sharePass } from "@/lib/actions/pass";
import { BRAND_DEFAULT } from "@/lib/brand";
import { emailConfigured } from "@/lib/email";
import { openPass, passReader, passSession } from "@/lib/pass";
import { LangSwitch } from "@/components/LangSwitch";
import { PubShell } from "@/components/PubShell";
import { ReaderLogin } from "@/components/ReaderLogin";
import { Submit } from "@/components/Submit";

type Params = { params: Promise<{ locale: string; id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  // « same-origin » : le lien du pass ne sort pas de Klubo
  return { title: (await openPass(id))?.name, robots: { index: false }, referrer: "same-origin" };
}

// Page du lecteur d'un pass commun. Tant que le pass est en préparation, elle n'existe que pour les lecteurs d'essai qui ont le lien.
export default async function PassReaderPage({ params }: Params) {
  const { locale, id } = await params;
  if (!isLocale(locale)) notFound();
  const pass = await openPass(id);
  if (!pass) notFound();
  const t = await getTranslations({ locale });
  const session = await passSession(pass.id);
  const reader = session && (await passReader(pass.id, session));
  const hidden = <><input type="hidden" name="locale" value={locale} /><input type="hidden" name="pass" value={pass.id} /></>;
  return (
    <PubShell brand={BRAND_DEFAULT} name="Klubo" logo={null} aside={<LangSwitch />}>
      <h1>{pass.name}</h1>
      <p className="lead">{t("passr.lead")}</p>
      <p className="msg">{t("passr.test")}</p>
      {!reader ? (
        emailConfigured() ? <ReaderLogin slug={pass.id} login={passLogin} /> : <p className="msg">{t("pw.unavailable")}</p>
      ) : (
        <>
          <div className="pub-bar">
            <span className="s">{t("reader.loggedAs", { email: reader.email })}</span>
            <form action={passLogout}>{hidden}<Submit className="pub-link">{t("pw.logout")}</Submit></form>
          </div>
          {reader.media.length === 0 && <p>{t("passr.none")}</p>}
          <div className="pub-offers">
            {reader.media.map((m) => (
              <section className="pub-offer" key={m.id}>
                <h2 style={{ overflowWrap: "anywhere" }}>{m.name}</h2>
                <p style={{ margin: 0 }}>{t(m.shared ? "passr.shared" : "passr.hidden", { name: m.name })}</p>
                <form action={sharePass}>{hidden}<input type="hidden" name="media" value={m.id} /><input type="hidden" name="on" value={m.shared ? "0" : "1"} /><Submit className="pub-link">{t(m.shared ? "passr.unshare" : "passr.share")}</Submit></form>
                {/* Lien simple : chaque ouverture crée un billet neuf, elle ne doit pas être préchargée */}
                <a className="pub-btn" href={`/api/pass/${pass.id}/go/${m.id}?l=${locale}`}>{t("passr.read", { name: m.name })}</a>
              </section>
            ))}
          </div>
          <p className="note">{t("passr.privacy")}</p>
        </>
      )}
    </PubShell>
  );
}
