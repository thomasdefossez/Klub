import { getTranslations } from "next-intl/server";
import { StancerKey, StancerRemove, StancerToggle } from "@/components/StancerForms";
import type { Locale } from "@/i18n/routing";
import { stancerLive, stancerStatus } from "@/lib/stancer";

/** « Mon compte » : Stancer, à la place de Stripe pour les cartes des nouveaux abonnés. Affichée seulement quand Stancer est ouvert. */
export async function StancerCard({ tenantId, owner, locale }: { tenantId: string; owner: boolean; locale: Locale }) {
  const [t, s] = await Promise.all([getTranslations({ locale, namespace: "stancer" }), stancerStatus(tenantId)]);
  const live = stancerLive();
  const steps = (
    <>
      <ol className="hint" style={{ margin: 0, paddingLeft: 20 }}>
        <li>{t(live ? "step1Live" : "step1")} <a href="https://manage.stancer.com/" target="_blank" rel="noopener noreferrer">{t("open")}</a></li>
        <li>{t("step2")}</li>
        <li>{t(live ? "step3Live" : "step3")}</li>
      </ol>
      <StancerKey again={!!s} />
    </>
  );
  return (
    <section className="box" id="stancer">
      <div className="row between">
        <h2>Stancer</h2>
        <span className="row">
          {!live && <span className="tag pending">{t("test")}</span>}
          {s && <span className={`tag ${s.broken ? "failed" : s.enabled ? "active" : ""}`}>{t(s.broken ? "broken" : s.enabled ? "on" : "off")}</span>}
        </span>
      </div>
      <p className="hint" style={{ margin: 0 }}>{t("lead")}</p>
      {!live && <p className="hint" style={{ margin: 0 }}>{t("testHelp")}</p>}
      {s?.broken && <p className="msg err" style={{ margin: 0 }}>{t("brokenHelp")}</p>}
      {!owner ? <p className="note">{t("err.ownerOnly")}</p> : (
        <>
          {!s || s.broken ? steps : <details><summary>{t("replace")}</summary><div className="stack" style={{ marginTop: 12 }}>{steps}</div></details>}
          {s && <div className="row">{!s.broken && <StancerToggle on={s.enabled} />}<StancerRemove /></div>}
          {s && <p className="note">{t("stay")}</p>}
        </>
      )}
    </section>
  );
}
