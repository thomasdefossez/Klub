import { z } from "zod";

// Réglages du paywall, partagés entre le serveur et l'écran « Paywall ».
export const LAYOUTS = ["inline", "modal"] as const;
export const KEEP_MAX = 10;
export type PaywallSettings = { headline: string | null; message: string | null; button: string | null; keep_paragraphs: number; layout: (typeof LAYOUTS)[number] };
export const PAYWALL_DEFAULT: PaywallSettings = { headline: null, message: null, button: null, keep_paragraphs: 3, layout: "inline" };
export const SETTINGS_COLUMNS = Object.keys(PAYWALL_DEFAULT).join(", ");

const text = (max: number) => z.string().trim().max(max).transform((v) => v.replace(/\s+/g, " ") || null);
export const paywallSettingsSchema = z.object({
  headline: text(80),
  message: text(200),
  button: text(30),
  keep_paragraphs: z.coerce.number().int().min(1).max(KEEP_MAX),
  layout: z.enum(LAYOUTS),
});
