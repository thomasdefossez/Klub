"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getMembership, requireUser, canEditOffers } from "@/lib/dal";
import { isLocale, defaultLocale } from "@/i18n/routing";
import { MIN_CENTS } from "@/lib/offers";
import { brandSchema, parsePriceCents } from "@/lib/validation";
import { parseVat } from "@/lib/vat-rules";

export type FormState = { error?: string; ok?: boolean } | undefined;
const FIRST_OFFERS = ["month", "year"] as const;
const loc = (fd: FormData) => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};

export async function createBrand(_: FormState, fd: FormData): Promise<FormState> {
  const locale = loc(fd);
  await requireUser(locale);
  const parsed = brandSchema.safeParse({ name: fd.get("name"), kind: fd.get("kind") });
  if (!parsed.success) return { error: "fixFields" };
  if (await getMembership()) redirect(`/${locale}/onboarding`);
  const supabase = await createClient();
  const { data: tid, error } = await supabase.rpc("create_tenant", { p_name: parsed.data.name, p_kind: parsed.data.kind });
  if (error || typeof tid !== "string") return { error: "genericError" };
  await supabase.from("tenants").update({ onboarding_step: 2, locale }).eq("id", tid);
  redirect(`/${locale}/onboarding`);
}

/** Étape « prix » de la mise en route : une offre mensuelle, une annuelle, et la TVA. La suite se fait dans l'onglet Offres. */
export async function saveFirstOffers(_: FormState, fd: FormData): Promise<FormState> {
  const locale = loc(fd);
  await requireUser(locale);
  const m = await getMembership();
  if (!m || !canEditOffers(m.role)) return { error: "genericError" };
  if (m.tenant.onboarding_step >= 3) redirect(`/${locale}/onboarding`);
  const rows = [];
  for (const kind of FIRST_OFFERS) {
    if (fd.get(`active_${kind}`) !== "on") continue;
    const cents = parsePriceCents(fd.get(`price_${kind}`));
    if (cents === null || cents < MIN_CENTS) return { error: "priceInvalid" };
    rows.push({ tenant_id: m.tenant.id, kind, price_cents: cents, active: true });
  }
  if (!rows.length) return { error: "needOne" };
  const vat = parseVat(fd.get("vat"));
  if (vat === undefined) return { error: "genericError" };
  const supabase = await createClient();
  // L'étape avance d'abord, et une seule fois : un double clic ne crée pas les offres en double
  const { data: moved, error: stuck } = await supabase.from("tenants").update({ vat_bps: vat, onboarding_step: 3 }).eq("id", m.tenant.id).lt("onboarding_step", 3).select("id");
  if (stuck) return { error: "genericError" };
  if (moved.length) {
    const { error } = await supabase.from("offers").insert(rows);
    if (error) {
      await supabase.from("tenants").update({ onboarding_step: 2 }).eq("id", m.tenant.id);
      return { error: "genericError" };
    }
    await supabase.rpc("log_action", { tid: m.tenant.id, act: "offers.create", tgt: rows.map((r) => `${r.kind}:${r.price_cents}`).concat(`vat:${vat ?? "none"}`).join(",") });
  }
  redirect(`/${locale}/onboarding`);
}
