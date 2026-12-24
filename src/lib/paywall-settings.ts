import { z } from "zod";

// Réglages du paywall, partagés entre le serveur et l'écran « Paywall ».
export const LAYOUTS = ["inline", "modal"] as const;
export const MODES = ["strict", "metered", "newsletter"] as const;
export const KEEP_MAX = 10;
export const FREE_MAX = 20;
export type PaywallSettings = {
  mode: (typeof MODES)[number];
  free_articles: number;
  open_social: boolean;
  open_search: boolean;
  headline: string | null;
  message: string | null;
  button: string | null;
  nl_headline: string | null;
  nl_message: string | null;
  keep_paragraphs: number;
  layout: (typeof LAYOUTS)[number];
};
export const PAYWALL_DEFAULT: PaywallSettings = {
  mode: "strict",
  free_articles: 3,
  open_social: false,
  open_search: false,
  headline: null,
  message: null,
  button: null,
  nl_headline: null,
  nl_message: null,
  keep_paragraphs: 3,
  layout: "inline",
};

const text = (max: number) => z.string().trim().max(max).transform((v) => v.replace(/\s+/g, " ") || null);
const bool = z.enum(["true", "false"]).transform((v) => v === "true");
export const paywallSettingsSchema = z.object({
  headline: text(80),
  message: text(200),
  button: text(30),
  keep_paragraphs: z.coerce.number().int().min(1).max(KEEP_MAX),
  layout: z.enum(LAYOUTS),
  mode: z.enum(MODES),
  free_articles: z.coerce.number().int().min(1).max(FREE_MAX),
  open_social: bool,
  open_search: bool,
  nl_headline: text(80),
  nl_message: text(200),
});
