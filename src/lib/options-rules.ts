// Règles de calcul des options et de la facture mensuelle, sans base ni réseau (testées dans tests/options.test.mjs).
export type OptionKey = "institutions" | "segments" | "assistant" | "tickets" | "print" | "delivery" | "onboarding";
export type OptionMode = "incl" | "paid" | "off";
export type CatalogOption = { key: OptionKey; billing: "month" | "once"; mode: OptionMode; available: boolean; price_cents: number | null; next_price_cents: number | null };
export type TenantOption = { option_key: OptionKey; state: "on" | "gift"; activated_on: string; ends_on: string | null };
export type Charge = { id: string; option_key: OptionKey; kind: "prorata" | "once"; month: string; amount_cents: number };
export type InvoiceLine = { kind: "subs"; quantity: number; cents: number } | { kind: "option"; key: OptionKey; cents: number } | { kind: "prorata" | "once"; key: OptionKey; month: string; cents: number };

/** Date du jour à Paris, AAAA-MM-JJ : les mois de facturation suivent l'heure française, comme en base. */
export const parisDay = (now = new Date()) => now.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
export const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
export function nextMonth(month: string) {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

/** Ce que coûte l'activation aujourd'hui pour finir le mois (jour compris). Même calcul que charge_activation en base. */
export function prorata(cents: number, today: string) {
  const [y, m, d] = today.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const left = days - d + 1;
  return { left, cents: Math.round((cents * left) / days) };
}

/** État affiché d'une option chez un média : une option dont la fin est passée n'existe plus. */
export function optionState(o: TenantOption | undefined, today: string): "no" | "on" | "gift" | "stop" {
  if (!o || (o.ends_on && o.ends_on <= today)) return "no";
  return o.ends_on ? "stop" : o.state;
}

/**
 * Lignes de la facture du mois : abonnés actifs, options payées tout le mois, puis montants figés le mois d'avant.
 * Une option activée pendant ce mois n'y est pas : son prorata est figé et passera sur la facture suivante.
 */
export function invoiceLines(p: { month: string; active: number; subsCents: number; catalog: CatalogOption[]; options: TenantOption[]; charges: Charge[]; upcoming?: boolean }): InvoiceLine[] {
  const lines: InvoiceLine[] = [];
  if (p.subsCents > 0) lines.push({ kind: "subs", quantity: p.active, cents: p.subsCents });
  for (const o of p.catalog) {
    if (o.mode !== "paid" && o.mode !== "off") continue; // comprise : rien à payer
    const mine = p.options.find((x) => x.option_key === o.key);
    if (!mine || mine.state !== "on" || o.billing !== "month" || mine.activated_on >= p.month || (mine.ends_on && mine.ends_on <= p.month)) continue;
    const cents = p.upcoming ? o.next_price_cents ?? o.price_cents : o.price_cents;
    if (cents) lines.push({ kind: "option", key: o.key, cents });
  }
  for (const c of p.charges) if (c.month < p.month) lines.push({ kind: c.kind, key: c.option_key, month: c.month, cents: c.amount_cents });
  return lines;
}
export const totalCents = (lines: InvoiceLine[]) => lines.reduce((t, l) => t + l.cents, 0);
