/** Cellule CSV. Une valeur qui commence comme une formule est neutralisée : un tableur l'exécuterait à l'ouverture. */
export const csvCell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
