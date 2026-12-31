// « Prêt à lancer ? » : ce qu'il reste à faire à un média avant ses premiers abonnés. Sans dépendance serveur (testé par npm test).
export type LaunchStep = "payment" | "offer" | "page" | "paywall";
export type LaunchFacts = {
  /** Carte (Stripe ou Stancer) ou PayPal : au moins un moyen de paiement qui encaisse */
  payment: boolean;
  /** Au moins une offre payante, visible sur la page d'abonnement */
  offer: boolean;
  /** « Ma page » a été enregistrée au moins une fois */
  page: boolean;
  /** Le script a déjà été chargé par un article réservé, sur le site du média */
  paywall: boolean;
  /** Quelqu'un s'est déjà abonné par la page */
  sold: boolean;
};

/** Les étapes, ou `null` quand la liste n'a plus lieu d'être : tout est coché, ou le premier abonné est arrivé. */
export function launchSteps(kind: string, f: LaunchFacts): { key: LaunchStep; done: boolean }[] | null {
  // Même ordre que la mise en route : le prix, puis le paiement. Une salle de sport ou une box n'a pas d'articles à réserver
  const keys: LaunchStep[] = ["offer", "payment", "page", ...(kind === "media" ? ["paywall" as const] : [])];
  if (f.sold || keys.every((k) => f[k])) return null;
  return keys.map((key) => ({ key, done: f[key] }));
}
