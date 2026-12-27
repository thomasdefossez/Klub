// TVA des abonnements vendus par un média. Taux en centièmes de point (210 = 2,10 %), 0 = pas de TVA.
export const vatRates = [2000, 1000, 550, 210, 0] as const;
export type VatBps = (typeof vatRates)[number];

/** Valeur du formulaire : un taux permis, `null` si rien n'est choisi, `undefined` si la valeur est refusée. */
export function parseVat(raw: unknown): VatBps | null | undefined {
  if (raw === "") return null;
  return typeof raw === "string" ? vatRates.find((r) => String(r) === raw) : undefined;
}

/** Taux Stripe compris dans le prix. Le libellé est imprimé sur la facture : sans TVA, il porte la mention légale. */
export function taxRateParams(bps: VatBps) {
  return {
    display_name: bps ? "TVA" : "TVA non applicable, art. 293 B du CGI",
    percentage: bps / 100,
    inclusive: true,
    country: "FR",
    metadata: { klubo_vat_bps: String(bps) },
  };
}
