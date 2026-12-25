// SIREN, SIRET et numéro de TVA : forme et clé de contrôle, sans appel extérieur.
export type CompanyIds = { siren: string; vat_number: string };
export type CompanyIdsError = "siren" | "vat" | "mismatch";

const EU = ["AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "EL", "ES", "FI", "FR", "HR", "HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK", "XI"];

function luhn(digits: string) {
  const sum = [...digits].reverse().reduce((total, c, i) => {
    const n = Number(c) * (i % 2 ? 2 : 1);
    return total + (n > 9 ? n - 9 : n);
  }, 0);
  return sum % 10 === 0;
}

/**
 * Nettoie et vérifie la saisie ; vide accepté. `keep` : « siren » ne garde que les 9 premiers chiffres d'un SIRET.
 * Du SIRET, seul le SIREN est contrôlé : ceux de La Poste ne suivent pas la clé habituelle.
 */
export function parseCompanyIds(siren: string, vat: string, keep: "siren" | "siret"): { ok: CompanyIds } | { error: CompanyIdsError } {
  const s = siren.replace(/[\s.\u00a0-]/g, "");
  const v = vat.replace(/[\s.\u00a0-]/g, "").toUpperCase();
  if (s && (!/^\d{9}(\d{5})?$/.test(s) || /^0{9}/.test(s) || !luhn(s.slice(0, 9)))) return { error: "siren" };
  if (v) {
    if (!/^[A-Z]{2}[0-9A-Z+*]{2,13}$/.test(v) || !EU.includes(v.slice(0, 2))) return { error: "vat" };
    if (v.startsWith("FR")) {
      const m = /^FR([0-9A-Z]{2})(\d{9})$/.exec(v);
      if (!m) return { error: "vat" };
      // Clé en chiffres : calculée depuis le SIREN. Les clés avec une lettre sont acceptées telles quelles.
      if (/^\d{2}$/.test(m[1]!) && Number(m[1]) !== (12 + 3 * (Number(m[2]) % 97)) % 97) return { error: "vat" };
      if (s && m[2] !== s.slice(0, 9)) return { error: "mismatch" };
    }
  }
  return { ok: { siren: keep === "siren" ? s.slice(0, 9) : s, vat_number: v } };
}
