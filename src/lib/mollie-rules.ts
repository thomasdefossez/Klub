// Règles Mollie sans base ni réseau (testées dans tests/mollie.test.mjs).
type Money = { currency: string; value: string };
export type MolliePayment = {
  id: string;
  status: "open" | "canceled" | "pending" | "authorized" | "expired" | "failed" | "paid";
  amount: Money;
  amountRefunded?: Money | null;
  amountChargedBack?: Money | null;
  sequenceType?: string;
  method?: string | null;
  mandateId?: string | null;
  customerId?: string | null;
  createdAt?: string;
  paidAt?: string | null;
  failedAt?: string | null;
  metadata?: { klubo_charge?: string; klubo_attempt?: number } | null;
  details?: { cardLabel?: string | null; cardNumber?: string | null; cardExpiryDate?: string | null; consumerAccount?: string | null } | null;
  _links?: { checkout?: { href: string } | null };
};

export const eur = (cents: number): Money => ({ currency: "EUR", value: (cents / 100).toFixed(2) });
const cents = (m: Money | null | undefined) => (m ? Math.round(Number(m.value) * 100) : 0);

/** Résultat définitif d'un paiement, ou `null` s'il est encore en route (un prélèvement SEPA met plusieurs jours). */
export function outcome(p: MolliePayment): "paid" | "failed" | null {
  if (p.status === "paid") return "paid";
  return p.status === "failed" || p.status === "canceled" || p.status === "expired" ? "failed" : null;
}

/** Argent reparti après coup : contesté auprès de la banque, ou remboursé en entier par le média. */
export function reversal(p: MolliePayment): "disputed" | "refunded" | null {
  const total = cents(p.amount);
  if (p.status !== "paid" || total === 0) return null;
  if (cents(p.amountChargedBack) > 0) return "disputed";
  return cents(p.amountRefunded) >= total ? "refunded" : null;
}

/** Expiration d'une carte, « 12/28 » ou « 2028-12-31 » selon les paiements, en « 12/2028 ». */
export function cardExpiry(raw: string | null | undefined): string | null {
  const short = /^(\d{2})\/(\d{2})$/.exec(raw ?? "");
  if (short) return `${short[1]}/20${short[2]}`;
  const long = /^(\d{4})-(\d{2})/.exec(raw ?? "");
  return long ? `${long[2]}/${long[1]}` : null;
}

/** Ce qu'on garde du moyen de paiement : de quoi le reconnaître, jamais le numéro. */
export function methodOf(p: MolliePayment) {
  const digits = (p.details?.cardNumber ?? p.details?.consumerAccount ?? "").replace(/\s/g, "");
  return {
    first: p.sequenceType === "first",
    mandate: p.mandateId ?? null,
    method: p.method ?? null,
    label: p.details?.cardLabel ?? null,
    last4: /[A-Za-z0-9]{4}$/.exec(digits)?.[0] ?? null,
    expires: cardExpiry(p.details?.cardExpiryDate),
  };
}

export const mollieLocale = { en: "en_GB", fr: "fr_FR", it: "it_IT", es: "es_ES", de: "de_DE" } as const;

/** Page de paiement de Mollie : seule adresse vers laquelle on envoie un lecteur. */
export function checkoutUrl(p: MolliePayment): string | null {
  try {
    const u = new URL(p._links?.checkout?.href ?? "");
    return u.protocol === "https:" && (u.hostname === "mollie.com" || u.hostname.endsWith(".mollie.com")) ? u.href : null;
  } catch {
    return null;
  }
}
