import { getTranslations } from "next-intl/server";
import { PayPalKeys, PayPalRemove, PayPalToggle } from "@/components/PayPalForms";
import type { Locale } from "@/i18n/routing";
import { paypalKeysUrl, paypalLive, paypalStatus } from "@/lib/paypal";

/** « Mon compte » : PayPal, en plus du paiement par carte. Affichée seulement quand PayPal est ouvert. */
export async function PayPalCard({ tenantId, owner, locale }: { tenantId: string; owner: boolean; locale: Locale }) {
  const [t, p] = await Promise.all([getTranslations({ locale, namespace: "paypal" }), paypalStatus(tenantId)]);
  const steps = (
    <>
      <ol className="hint" style={{ margin: 0, paddingLeft: 20 }}>
        <li>{t("step1")}</li>
        <li>{t("step2")} <a href={paypalKeysUrl()} target="_blank" rel="noopener noreferrer">{t("open")}</a></li>
        <li>{t("step3")}</li>
      </ol>
      <PayPalKeys again={!!p} />
    </>
  );
  return (
    <section className="box" id="paypal">
      <div className="row between">
        <h2>PayPal</h2>
        <span className="row">
          {!paypalLive() && <span className="tag pending">{t("test")}</span>}
          {p && <span className={`tag ${p.broken ? "failed" : p.enabled ? "active" : ""}`}>{t(p.broken ? "broken" : p.enabled ? "on" : "hidden")}</span>}
        </span>
      </div>
      <p className="hint" style={{ margin: 0 }}>{t("lead")}</p>
      {!paypalLive() && <p className="hint" style={{ margin: 0 }}>{t("testHelp")}</p>}
      {p?.broken && <p className="msg err" style={{ margin: 0 }}>{t("brokenHelp")}</p>}
      {!owner ? <p className="note">{t("err.ownerOnly")}</p> : (
        <>
          {!p || p.broken ? steps : <details><summary>{t("replace")}</summary><div className="stack" style={{ marginTop: 12 }}>{steps}</div></details>}
          {p && <div className="row">{!p.broken && <PayPalToggle on={p.enabled} />}<PayPalRemove /></div>}
          {p && <p className="note">{t("stay")}</p>}
        </>
      )}
    </section>
  );
}
