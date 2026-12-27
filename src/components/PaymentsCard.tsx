import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ChooseProvider, LinkMollie } from "@/components/MollieForms";
import type { Locale } from "@/i18n/routing";
import { mollieState, refreshMollie, sellerOf } from "@/lib/mollie";
import { stripeLive } from "@/lib/server-env";
import { createClient } from "@/lib/supabase/server";

const RESULTS = ["ok", "noProfile", "other", "cancelled", "error"] as const;

/** « Mon compte » : chez qui arrivent les paiements des nouveaux abonnés. Affichée seulement quand Mollie est ouvert. */
export async function PaymentsCard({ tenantId, owner, locale, result }: { tenantId: string; owner: boolean; locale: Locale; result?: string | string[] }) {
  const t = await getTranslations({ locale, namespace: "payset" });
  let mollie = await mollieState(tenantId);
  if (mollie && mollie.live && !mollie.canReceive && !mollie.broken) {
    await refreshMollie(tenantId);
    mollie = await mollieState(tenantId);
  }
  const [seller, { data: acc }] = await Promise.all([
    sellerOf(tenantId),
    (await createClient()).from("stripe_accounts").select("charges_enabled").eq("tenant_id", tenantId).eq("livemode", stripeLive()).maybeSingle(),
  ]);
  const stripeOk = !!acc?.charges_enabled;
  const r = RESULTS.find((x) => x === result);
  const badge = (ok: boolean, started: boolean, broken = false) => <span className={`tag ${ok ? "active" : broken ? "failed" : started ? "pending" : ""}`}>{t(ok ? "on" : broken ? "broken" : started ? "pending" : "off")}</span>;
  const chosen = (p: "stripe" | "mollie", ok: boolean) =>
    ok && (seller.provider === p ? <span className="s">{t("chosen")}</span> : owner && <ChooseProvider to={p} label={t("choose", { name: p === "stripe" ? "Stripe" : "Mollie" })} />);
  return (
    <section className="box" id="payments">
      <div><h2>{t("title")}</h2><p className="hint">{t("lead")}</p></div>
      {r && <p className={`msg ${r === "ok" ? "" : "err"}`} role="status" style={{ margin: 0 }}>{t(`result.${r}`)}</p>}
      <div className="list">
        <div className="li">
          <span style={{ flex: "1 1 220px" }}><b>Stripe</b><br /><span className="s">{t("stripeLine")}</span></span>
          {badge(stripeOk, !!acc)}
          {chosen("stripe", stripeOk)}
          {!stripeOk && owner && <Link className="ghost" href={`/${locale}/onboarding?pay=stripe`}>{t("connect")}</Link>}
        </div>
        <div className="li">
          <span style={{ flex: "1 1 220px" }}><b>Mollie</b>{mollie && ` · ${mollie.name}`}<br /><span className="s">{t("mollieLine")}</span></span>
          {mollie && !mollie.live && <span className="tag pending">{t("test")}</span>}
          {badge(!!mollie?.ready, !!mollie, mollie?.broken)}
          {chosen("mollie", !!mollie?.ready)}
          {owner && (!mollie || mollie.broken) && <LinkMollie from="account" label={t(mollie ? "again" : "connect")} />}
        </div>
      </div>
      {mollie?.broken && <p className="msg err" style={{ margin: 0 }}>{t("brokenHelp")}</p>}
      {mollie && !mollie.broken && !mollie.ready && <p className="hint" style={{ margin: 0 }}>{t("pendingHelp")}</p>}
      <p className="note">{t(owner ? "stay" : "ownerOnly")}</p>
    </section>
  );
}
