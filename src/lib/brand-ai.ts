import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { SiteStyle } from "@/lib/site-brand";

// Génère des réglages de marque à partir d'une description libre. La clé reste côté serveur ;
// la réponse est revalidée par brandStyleSchema avant d'arriver dans le formulaire (rien n'est enregistré ici).
const MODEL = "claude-opus-5-5";

// Un espace ou un retour à la ligne collé avec la clé ne doit pas la rendre inutilisable
export const aiKey = () => (process.env.ANTHROPIC_API_KEY ?? "").trim();
/** Ce qui ne va pas avec la clé, sans jamais montrer sa valeur */
export const aiIssue = (): "missing" | "format" | null => (!aiKey() ? "missing" : /^sk-ant-\S+$/.test(aiKey()) ? null : "format");
export const aiConfigured = () => aiIssue() === null;
/** Cause d'un échec, pour les journaux : l'explication d'Anthropic sur la requête (crédit épuisé, accès au modèle…), jamais notre clé ni la question. */
export const aiFailure = (e: unknown): string =>
  e instanceof Anthropic.APIError ? [e.name, e.status, e.errorCode ?? e.type, e.apiMessage?.slice(0, 200), e.requestID].filter(Boolean).join(" | ") : e instanceof Error ? e.name : "unknown";

const Suggestion = z.object({
  primary_color: z.string().describe("Main brand colour, #RRGGBB, used for buttons"),
  accent_color: z.string().describe("Accent colour, #RRGGBB, used for highlights and the best-offer badge"),
  bg_color: z.string().describe("Page background, #RRGGBB"),
  font: z.enum(["modern", "editorial", "classic", "pop"]),
  corners: z.enum(["round", "soft", "square"]),
  headline: z.string().describe("Page headline, max 80 characters"),
  tagline: z.string().describe("Short pitch under the headline, max 200 characters"),
  why: z.string().describe("One sentence explaining the choices, max 160 characters"),
});
export type BrandSuggestion = z.infer<typeof Suggestion>;

const LANG: Record<string, string> = { en: "English", fr: "French", it: "Italian", es: "Spanish", de: "German" };

const SYSTEM = `You design the public subscription page of a brand (a media outlet, an app, a sports club, a box, a training company, a non-profit...).
From the owner's description, choose:
- three colours as #RRGGBB: primary (buttons; white or near-black text must stay readable on it), accent (highlights), background (usually light; a dark background is fine if the description asks for it). Keep primary clearly distinct from the background.
- a font family: "modern" (geometric sans), "editorial" (expressive serif headlines, magazine feel), "classic" (traditional serif, institutional), "pop" (bold rounded display, playful).
- corners: "round" (pill buttons, friendly), "soft" (slightly rounded, neutral), "square" (sharp, serious or luxury).
- a headline (max 80 characters) and a tagline (max 200 characters) that invite people to subscribe, in the brand's voice, without inventing prices, figures or promises that the owner did not give.
When a <page_style> block is given, it was measured on a page whose look the owner likes, most used first. Follow it closely: take primary, accent and background from its colours (prefer "button backgrounds" for primary), pick the font family and corners nearest to its fonts and button corners. The owner's own words win where they differ. That page may belong to someone else: write the texts for the owner's brand only.
Never mention the software that hosts the page or any payment provider. Write headline, tagline and why in the requested language.`;

let client: Anthropic | undefined;

export async function suggestBrand(input: { description: string; brandName: string; kind: string; locale: string; style?: SiteStyle }): Promise<BrandSuggestion | null> {
  client ??= new Anthropic({ apiKey: aiKey(), timeout: 60_000, maxRetries: 1 });
  const s = input.style;
  const seen = s ? `\n\n<page_style>\ncolours: ${s.colors.join(", ") || "unknown"}\nbutton backgrounds: ${s.buttons.join(", ") || "unknown"}\nfonts: ${s.fonts.join(", ") || "unknown"}\nbutton corners (border-radius): ${s.corners.join(", ") || "unknown"}\n</page_style>` : "";
  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(Suggestion) },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: `Brand name: ${input.brandName}\nActivity: ${input.kind}\nLanguage for texts: ${LANG[input.locale] ?? "English"}\n\nOwner's description:\n<description>\n${input.description}\n</description>${seen}`,
      },
    ],
  });
  if (response.stop_reason === "refusal") return null;
  return response.parsed_output ?? null;
}
