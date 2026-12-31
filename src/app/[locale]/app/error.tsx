"use client";
import { useTranslations } from "next-intl";

/** Une lecture a échoué : on le dit, plutôt que d'afficher des chiffres faux ou une page blanche. */
export default function AppError({ retry }: { retry: () => void }) {
  const t = useTranslations("common");
  return (
    <section className="box" role="alert">
      <h1 style={{ fontSize: "clamp(24px,3vw,32px)" }}>{t("errorTitle")}</h1>
      <p>{t("errorLead")}</p>
      <div><button type="button" className="btn" onClick={() => retry()}>{t("retry")}</button></div>
    </section>
  );
}
