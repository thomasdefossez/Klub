// Règles du portage, sans base ni réseau (testées dans tests/delivery.test.mjs).

/** Codes postaux tapés librement : espaces, virgules ou retours à la ligne. null si l'un d'eux n'a pas 5 chiffres, ou au-delà de 60. */
export function parsePostcodes(raw: string): string[] | null {
  const list = [...new Set(raw.split(/[\s,;]+/).filter(Boolean))].sort();
  return list.length <= 60 && list.every((c) => /^\d{5}$/.test(c)) ? list : null;
}

/** « 0,185 » : 185 millièmes d'euro par exemplaire. Vide = 0. null si illisible ou au-delà de 100 €. */
export function parseRate(raw: string): number | null {
  const v = raw.trim().replace(",", ".") || "0";
  if (!/^\d{1,3}(\.\d{1,3})?$/.test(v)) return null;
  const mills = Math.round(Number(v) * 1000);
  return mills <= 100_000 ? mills : null;
}

/** Mois affiché (AAAA-MM-01) : celui demandé s'il est lisible et pas dans le futur lointain, sinon le mois en cours. */
export function pickMonth(raw: unknown, today: string): string {
  const current = `${today.slice(0, 7)}-01`;
  if (typeof raw !== "string" || !/^20\d\d-(0[1-9]|1[0-2])$/.test(raw)) return current;
  const month = `${raw}-01`;
  return month > shiftMonth(current, 12) ? current : month;
}
export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}
