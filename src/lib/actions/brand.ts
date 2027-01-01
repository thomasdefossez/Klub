"use server";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { getMembership, requireUser, canEditOffers } from "@/lib/dal";
import { isLocale, defaultLocale } from "@/i18n/routing";
import { brandStyleSchema } from "@/lib/validation";
import { HEX } from "@/lib/brand";
import { closest, findLink } from "@/lib/site-brand";
import { readSiteStyle } from "@/lib/site-css";

export type BrandState = { ok?: boolean; error?: "fixFields" | "forbidden" | "genericError" | "logoType" | "logoSize" } | undefined;
const loc = (fd: FormData) => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};
const MAX_LOGO = 500 * 1024;

async function editor(fd: FormData) {
  await requireUser(loc(fd));
  const m = await getMembership();
  return m && canEditOffers(m.role) ? m : null;
}

function refresh(locale: string, slug: string) {
  revalidatePath(`/${locale}/app/brand`);
  revalidatePath(`/[locale]/s/${slug}`, "page");
}

export async function saveBrand(_: BrandState, fd: FormData): Promise<BrandState> {
  const m = await editor(fd);
  if (!m) return { error: "forbidden" };
  const parsed = brandStyleSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { error: "fixFields" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("brand_settings")
    .upsert({ tenant_id: m.tenant.id, ...parsed.data, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" });
  if (error) {
    console.error("brand save failed", error.code);
    return { error: "genericError" };
  }
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "brand.update", tgt: `${parsed.data.font}:${parsed.data.primary_color}` });
  refresh(loc(fd), m.tenant.slug);
  return { ok: true };
}

// Le type réel du fichier est lu dans ses premiers octets : on ne se fie ni à l'extension ni au type annoncé.
// SVG refusé (il peut contenir du script).
function sniff(b: Uint8Array): "png" | "jpg" | "webp" | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "webp";
  return null;
}
const MIME = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" } as const;

export async function uploadLogo(_: BrandState, fd: FormData): Promise<BrandState> {
  const m = await editor(fd);
  if (!m) return { error: "forbidden" };
  const file = fd.get("logo");
  if (!(file instanceof File) || file.size === 0) return { error: "logoType" };
  if (file.size > MAX_LOGO) return { error: "logoSize" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = sniff(bytes);
  if (!ext) return { error: "logoType" };
  const db = adminClient();
  const path = `${m.tenant.id}/logo-${randomBytes(8).toString("hex")}.${ext}`;
  const up = await db.storage.from("brand").upload(path, bytes, { contentType: MIME[ext], cacheControl: "31536000", upsert: false });
  if (up.error) {
    console.error("logo upload failed", up.error.message);
    return { error: "genericError" };
  }
  const { data: prev } = await db.from("brand_settings").select("logo_path").eq("tenant_id", m.tenant.id).maybeSingle();
  const { error } = await db.from("brand_settings").upsert({ tenant_id: m.tenant.id, logo_path: path, updated_at: new Date().toISOString() } as never, { onConflict: "tenant_id" });
  if (error) {
    await db.storage.from("brand").remove([path]);
    console.error("logo save failed", error.code);
    return { error: "genericError" };
  }
  const old = (prev as { logo_path: string | null } | null)?.logo_path;
  if (old) await db.storage.from("brand").remove([old]);
  const supabase = await createClient();
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "brand.logo", tgt: path });
  refresh(loc(fd), m.tenant.slug);
  return { ok: true };
}

export async function removeLogo(_: BrandState, fd: FormData): Promise<BrandState> {
  const m = await editor(fd);
  if (!m) return { error: "forbidden" };
  const db = adminClient();
  const { data: prev } = await db.from("brand_settings").select("logo_path").eq("tenant_id", m.tenant.id).maybeSingle();
  const old = (prev as { logo_path: string | null } | null)?.logo_path;
  if (old) {
    await db.from("brand_settings").update({ logo_path: null } as never).eq("tenant_id", m.tenant.id);
    await db.storage.from("brand").remove([old]);
  }
  refresh(loc(fd), m.tenant.slug);
  return { ok: true };
}

// ——— Création par description (IA) ———
export type AiState =
  | { ok: true; suggestion: Omit<import("@/lib/brand").Brand, "layout">; why: string; site: string | null; n: number }
  | { ok?: false; error: "forbidden" | "tooShort" | "tooMany" | "unreadable" | "unavailable" | "genericError" }
  | undefined;
const AI_PER_HOUR = 10;

export async function suggestFromPrompt(_: AiState, fd: FormData): Promise<AiState> {
  const m = await editor(fd);
  if (!m) return { error: "forbidden" };
  const { aiConfigured, aiFailure, suggestBrand } = await import("@/lib/brand-ai");
  if (!aiConfigured()) return { error: "unavailable" };
  const description = String(fd.get("prompt") ?? "").trim().slice(0, 600);
  if (description.length < 8) return { error: "tooShort" };
  const supabase = await createClient();
  // Garde-fou coût : 10 générations par heure et par compte
  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await supabase.from("audit_log").select("id", { count: "exact", head: true }).eq("tenant_id", m.tenant.id).eq("action", "brand.ai").gte("at", since);
  if ((count ?? 0) >= AI_PER_HOUR) return { error: "tooMany" };
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "brand.ai", tgt: `${description.length} chars` });
  try {
    // Un lien collé est ouvert pour de vrai. Illisible : on le dit, plutôt que de laisser l'IA deviner.
    const found = findLink(description);
    const page = found && (await readSiteStyle(found.link));
    if (found && !page) return { error: "unreadable" };
    const words = found ? found.words : description;
    const s = await suggestBrand({ style: page?.style, description: words || "(none: follow the page style)", brandName: m.tenant.name, kind: m.tenant.kind, locale: loc(fd) });
    if (!s) return { error: "genericError" };
    // Un lien seul : chaque couleur est l'une de celles de la page. Avec des mots, le client peut en demander d'autres.
    const palette = page && !words && page.style.colors.length ? [...page.style.colors, ...page.style.buttons, "#FFFFFF"] : null;
    const color = (c: string) => (palette && HEX.test(c) ? closest(c, palette) : c.toUpperCase());
    // La mise en page reste au choix du client
    const parsed = brandStyleSchema.omit({ layout: true }).safeParse({
      primary_color: color(s.primary_color),
      accent_color: color(s.accent_color),
      bg_color: color(s.bg_color),
      font: s.font,
      corners: s.corners,
      headline: s.headline.slice(0, 80),
      tagline: s.tagline.slice(0, 200),
    });
    if (!parsed.success) return { error: "genericError" };
    return { ok: true, suggestion: { ...parsed.data, logo_path: null }, why: s.why.slice(0, 200), site: page?.host ?? null, n: Date.now() };
  } catch (e) {
    console.error("brand ai failed", aiFailure(e));
    return { error: "genericError" };
  }
}
