export const locales = ["en", "fr", "it", "es", "de"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "en";
export const localeNames: Record<Locale, string> = { en: "EN", fr: "FR", it: "IT", es: "ES", de: "DE" };
export const localeFullNames: Record<Locale, string> = { en: "English", fr: "Français", it: "Italiano", es: "Español", de: "Deutsch" };
export const intlLocale: Record<Locale, string> = { en: "en-GB", fr: "fr-FR", it: "it-IT", es: "es-ES", de: "de-DE" };
export function isLocale(v: unknown): v is Locale {
  return typeof v === "string" && (locales as readonly string[]).includes(v);
}
