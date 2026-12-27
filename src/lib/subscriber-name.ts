type Person = { email: string; first_name: string | null; last_name: string | null; org_name: string | null; anonymized_at: string | null };
/** Nom affiché d'un abonné, celui de l'organisation si c'en est une ; `anon` est le libellé « Abonné anonymisé » dans la langue de la page. */
export const subscriberName = (s: Person, anon: string) => (s.anonymized_at ? anon : s.org_name || [s.first_name, s.last_name].filter(Boolean).join(" ") || s.email);
