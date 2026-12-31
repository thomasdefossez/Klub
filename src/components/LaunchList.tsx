import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import type { LaunchStep } from "@/lib/launch-rules";

type Props = {
  locale: Locale;
  steps: { key: LaunchStep; done: boolean }[];
  /** La mise en route (prix, puis Stripe) n'est pas finie */
  settingUp: boolean;
  /** Stripe, ou « Mon compte » si le média encaisse déjà autrement */
  payHref: string;
  /** Autres moyens de paiement ouverts à ce média, dans « Mon compte » */
  others: { id: string; name: string }[];
};

/** « Prêt à lancer ? » : en haut du tableau de bord, seulement avant le lancement. */
export async function LaunchList({ locale, steps, settingUp, payHref, others }: Props) {
  const t = await getTranslations({ locale, namespace: "launch" });
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done)?.key;
  const base = `/${locale}/app`;
  const href: Record<LaunchStep, string> = {
    payment: payHref,
    offer: settingUp ? `/${locale}/onboarding` : `${base}/offers`,
    page: `${base}/brand`,
    paywall: `${base}/paywall#install`,
  };
  return (
    <section className="box launch" aria-labelledby="launch-title">
      <div className="row between">
        <h2 id="launch-title">{t("title")}</h2>
        <span className="tag">{t("count", { n: done, total: steps.length })}</span>
      </div>
      <ol>
        {steps.map(({ key, done: ok }) => (
          <li key={key} className={ok ? "ok" : key === next ? "next" : undefined}>
            <span className="tick" aria-hidden="true">{ok ? "✓" : ""}</span>
            <div>
              <Link href={href[key]}>{t(`${key}.title`)}</Link>
              <span className="sr"> {t(ok ? "done" : "todo")}</span>
              {!ok && <p className="s">{t(`${key}.how`)}</p>}
              {!ok && key === "payment" && others.length > 0 && (
                <p className="s">{t("payment.or")} {others.map((o, i) => <span key={o.id}>{i > 0 && ", "}<Link href={`${base}/account#${o.id}`}>{o.name}</Link></span>)}</p>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
