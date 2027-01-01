// Marque blanche : réglages d'apparence de la page publique (partagé serveur / navigateur).
import type { CSSProperties } from "react";

export const FONTS = ["modern", "editorial", "classic", "pop"] as const;
export const CORNERS = ["round", "soft", "square"] as const;
/** simple : toutes les offres ; toggle : cartes, une durée à la fois ; tabs : un onglet par offre et son détail */
export const LAYOUTS = ["simple", "toggle", "tabs"] as const;
export type BrandLayout = (typeof LAYOUTS)[number];
export type BrandFont = (typeof FONTS)[number];
export type BrandCorners = (typeof CORNERS)[number];
export type Brand = {
  primary_color: string;
  accent_color: string;
  bg_color: string;
  font: BrandFont;
  corners: BrandCorners;
  layout: BrandLayout;
  headline: string | null;
  tagline: string | null;
  logo_path: string | null;
};

export const BRAND_DEFAULT: Brand = {
  primary_color: "#1B1238",
  accent_color: "#FF5CA8",
  bg_color: "#FFFFFF",
  font: "modern",
  corners: "round",
  layout: "simple",
  headline: null,
  tagline: null,
  logo_path: null,
};

export const HEX = /^#[0-9A-Fa-f]{6}$/;

function luminance(hex: string) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
// Texte lisible posé sur une couleur : noir ou blanc, celui qui contraste le plus
export const inkOn = (hex: string) => (contrast(hex, "#111111") >= contrast(hex, "#FFFFFF") ? "#111111" : "#FFFFFF");

const RADIUS: Record<BrandCorners, [string, string]> = { round: ["999px", "22px"], soft: ["12px", "14px"], square: ["2px", "2px"] };
const FONT_VARS: Record<BrandFont, [string, string]> = {
  modern: ["var(--f-modern-d)", "var(--f-modern-b)"],
  editorial: ["var(--f-editorial-d)", "var(--f-editorial-b)"],
  classic: ["var(--f-classic-d)", "var(--f-classic-b)"],
  pop: ["var(--font-display)", "var(--font-body)"],
};

// Variables CSS appliquées à la page publique et à l'aperçu. Les couleurs sont validées (hex) avant d'arriver ici.
export function brandStyle(b: Brand): CSSProperties {
  const safe = (v: string, d: string) => (HEX.test(v) ? v : d);
  const primary = safe(b.primary_color, BRAND_DEFAULT.primary_color);
  const accent = safe(b.accent_color, BRAND_DEFAULT.accent_color);
  const bg = safe(b.bg_color, BRAND_DEFAULT.bg_color);
  const [btn, card] = RADIUS[b.corners] ?? RADIUS.round;
  const [fd, fb] = FONT_VARS[b.font] ?? FONT_VARS.modern;
  return {
    "--p": primary,
    // Nom du média écrit sur le fond : la couleur principale si elle s'y lit, sinon celle du texte
    "--p-name": contrast(primary, bg) >= 3 ? primary : inkOn(bg),
    "--p-ink": inkOn(primary),
    "--a": accent,
    "--a-ink": inkOn(accent),
    "--bgc": bg,
    "--txt": inkOn(bg),
    "--r-btn": btn,
    "--r-card": card,
    "--pf-d": `${fd}, system-ui, sans-serif`,
    "--pf-b": `${fb}, system-ui, sans-serif`,
  } as CSSProperties;
}

export function logoUrl(supabaseUrl: string, path: string | null) {
  return path ? `${supabaseUrl}/storage/v1/object/public/brand/${path}` : null;
}
