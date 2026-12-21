// Une session ne peut changer le mot de passe que si elle vient d'un lien « mot de passe oublié » récent (AUTH-11).
// Sans ce contrôle, une session volée suffirait à changer le mot de passe et à déconnecter la vraie personne.
export const RECOVERY_WINDOW_S = 30 * 60;

type Amr = Array<string | { method?: string; timestamp?: number }>;

export function isRecentRecovery(claims: { amr?: unknown } | null | undefined, now = Date.now() / 1000) {
  const amr = (Array.isArray(claims?.amr) ? claims.amr : []) as Amr;
  return amr.some((a) => {
    if (typeof a === "string") return a === "recovery";
    return a?.method === "recovery" && typeof a.timestamp === "number" && now - a.timestamp <= RECOVERY_WINDOW_S;
  });
}
