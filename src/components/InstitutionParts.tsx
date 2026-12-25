import { useTranslations } from "next-intl";
import type { Institution, InstitutionState } from "@/lib/institutions-rules";

const TAG: Record<InstitutionState, string> = { active: "active", soon: "pending", full: "pending", ended: "cancelled", cut: "cancelled" };
export function InstitutionTag({ state, big }: { state: InstitutionState; big?: boolean }) {
  const t = useTranslations("inst.state");
  return <span className={`tag ${TAG[state]}`} style={big ? { fontSize: 14, padding: "6px 14px" } : undefined}>{t(state)}</span>;
}

/** Places prises, avec la jauge si la licence a une limite */
export function Seats({ i }: { i: Pick<Institution, "readers" | "seats"> }) {
  const t = useTranslations("inst");
  if (i.seats === null) return <span>{t("readers", { n: i.readers })}</span>;
  return (
    <span className="inst-seats">
      <span>{t("readersOf", { n: i.readers, max: i.seats })}</span>
      <span className="gauge" aria-hidden="true"><i style={{ width: `${Math.min(100, (i.readers / i.seats) * 100)}%` }} /></span>
    </span>
  );
}

export function WhoReads() {
  const t = useTranslations("inst");
  return <section className="box"><h2>{t("whoTitle")}</h2><p style={{ margin: 0 }}>{t("who1")}</p><p style={{ margin: 0 }}>{t("who2")}</p><p className="hint">{t("who3")}</p></section>;
}
