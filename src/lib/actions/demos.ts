"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defaultLocale, isLocale, locales } from "@/i18n/routing";
import { HEX } from "@/lib/brand";
import { readProspect } from "@/lib/demos";
import { requireEditor } from "@/lib/editor";
import { FetchError, type FetchIssue } from "@/lib/safe-fetch";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

const loc = (fd: FormData) => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};

const ISSUES: Record<FetchIssue, string> = {
  badUrl: "Cette adresse ne peut pas être lue. Elle doit ressembler à www.lemedia.fr.",
  notFound: "Aucune page à cette adresse. Vérifie l'orthographe.",
  refused: "Ce site ne laisse pas Klubo lire ses pages (protection contre les robots, ou page privée). Essaie l'adresse d'un autre article.",
  timeout: "Ce site met trop de temps à répondre. Réessaie, ou colle l'adresse d'un article.",
  notPage: "Cette adresse ne mène pas à une page web. Colle celle d'un article.",
  tooBig: "Cette page est trop lourde pour être copiée. Colle l'adresse d'un autre article.",
};

export type DemoState = { error?: string; site?: string; ok?: boolean } | undefined;

export async function createDemo(_: DemoState, fd: FormData): Promise<DemoState> {
  const locale = loc(fd);
  await requireEditor(locale);
  const site = String(fd.get("site") ?? "").trim().slice(0, 1000);
  const lang = z.enum(locales).safeParse(fd.get("lang"));
  if (!lang.success) return { site, error: "Choisis la langue de la démo." };
  let read: Awaited<ReturnType<typeof readProspect>>;
  try {
    read = await readProspect(site);
  } catch (e) {
    if (e instanceof FetchError) return { site, error: ISSUES[e.issue] };
    console.error("demo read", e instanceof Error ? e.message : "failed");
    return { site, error: "La démo n'a pas pu être préparée. Réessaie." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_create_demo", {
    p_name: read.name, p_page_url: read.url, p_locale: lang.data, p_primary: read.primary, p_accent: read.accent, p_logo: read.icon, p_html: read.html,
  });
  if (error) {
    console.error("demo create", error.code);
    return { site, error: error.message === "too many demos" ? "Tu as déjà 100 démos en cours. Supprimes-en une." : "La démo n'a pas été enregistrée. Réessaie." };
  }
  revalidatePath(`/${locale}/admin/demos`);
  redirect(`/${locale}/admin/demos/${data}`);
}

const styleSchema = z.object({ id: uuidSchema, name: z.string().trim().min(2).max(60), primary: z.string().regex(HEX), accent: z.string().regex(HEX) });

export async function updateDemo(_: DemoState, fd: FormData): Promise<DemoState> {
  const locale = loc(fd);
  await requireEditor(locale);
  const p = styleSchema.safeParse(Object.fromEntries(["id", "name", "primary", "accent"].map((k) => [k, fd.get(k)])));
  if (!p.success) return { error: "Vérifie le nom : entre 2 et 60 caractères." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_update_demo", { p_id: p.data.id, p_name: p.data.name, p_primary: p.data.primary, p_accent: p.data.accent, p_show_logo: fd.get("logo") === "on" });
  if (error) return { error: "Le changement n'a pas été enregistré. Recharge la page et réessaie." };
  revalidatePath(`/${locale}/admin/demos`, "layout");
  return { ok: true };
}

export async function removeDemo(fd: FormData) {
  const locale = loc(fd);
  await requireEditor(locale);
  const id = uuidSchema.safeParse(fd.get("id"));
  if (!id.success) throw new Error("invalid demo id");
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_remove_demo", { p_id: id.data });
  if (error) throw new Error(`admin_remove_demo: ${error.code}`);
  revalidatePath(`/${locale}/admin/demos`);
  redirect(`/${locale}/admin/demos`);
}
