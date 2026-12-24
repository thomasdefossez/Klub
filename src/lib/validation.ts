import { z } from "zod";

// Schémas de validation serveur (INP-01). Les champs inconnus sont ignorés, les longueurs bornées.
export const emailSchema = z.string().trim().toLowerCase().max(120).email();
export const signupSchema = z.object({
  firstName: z.string().trim().min(1).max(40),
  email: emailSchema,
  password: z.string().min(12).max(128),
  terms: z.literal("on"),
});
export const newPasswordSchema = z
  .object({ password: z.string().min(12).max(128), confirm: z.string().max(128) })
  .refine((v) => v.password === v.confirm, { path: ["confirm"] });
export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) });
export const kinds = ["media", "soft", "sport", "box", "learn", "asso"] as const;
export const brandSchema = z.object({ name: z.string().trim().min(2).max(60), kind: z.enum(kinds) });
export const offerKinds = ["month", "year", "trial", "duo"] as const;
export type OfferKind = (typeof offerKinds)[number];

// "7,99" ou "7.99" -> 799 centimes ; refuse au-delà de 2 décimales ou de 10 000 €
export function parsePriceCents(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().replace(",", ".");
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(v)) return null;
  const cents = Math.round(Number(v) * 100);
  return cents >= 0 && cents <= 1_000_000 ? cents : null;
}
export const roleSchema = z.enum(["admin", "manager", "viewer"]);
export const uuidSchema = z.string().uuid();
export const statusSchema = z.enum(["active", "paused", "cancelled"]);

// Recherche : on neutralise les jokers LIKE pour qu'un "%" saisi ne liste pas tout
export function likeSafe(q: string) {
  return q.trim().slice(0, 60).replace(/[\\%_]/g, (c) => "\\" + c);
}

// Marque blanche : couleurs hex strictes (elles finissent dans du CSS), textes bornés
const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
const optText = (max: number) => z.string().trim().max(max).transform((v) => (v === "" ? null : v));
export const brandStyleSchema = z.object({
  primary_color: hex,
  accent_color: hex,
  bg_color: hex,
  font: z.enum(["modern", "editorial", "classic", "pop"]),
  corners: z.enum(["round", "soft", "square"]),
  headline: optText(80),
  tagline: optText(200),
});

// Adresse postale : pays limité à ceux qu'on propose ; code postal à 5 chiffres pour la France
export const addressCountries = ["FR", "BE", "CH", "LU", "MC", "DE", "ES", "IT", "GB"] as const;
const oneLine = (max: number) => z.string().trim().max(max).transform((v) => v.replace(/\s+/g, " "));
/** Nom sur l'enveloppe */
export const recipientSchema = oneLine(80);
export const addressSchema = z
  .object({
    line1: oneLine(100).pipe(z.string().min(3)),
    line2: oneLine(100).transform((v) => v || null),
    postcode: oneLine(12).pipe(z.string().min(2)),
    city: oneLine(60).pipe(z.string().min(1)),
    country: z.enum(addressCountries),
  })
  .transform((v) => (v.country === "FR" ? { ...v, postcode: v.postcode.replace(/\s/g, "") } : v))
  .refine((v) => v.country !== "FR" || /^\d{5}$/.test(v.postcode), { path: ["postcode"] });
