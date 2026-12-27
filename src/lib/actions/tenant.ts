"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getMembership, requireUser, canEditOffers } from "@/lib/dal";
import { isLocale, defaultLocale } from "@/i18n/routing";
import { hasOption } from "@/lib/options";
import { brandSchema, offerKinds, parsePriceCents } from "@/lib/validation";
import { parseVat } from "@/lib/vat-rules";

export type FormState = { error?: string; ok?: boolean } | undefined;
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

// Le prix vient du formulaire mais il est validé ici, puis par la contrainte de la base (PAY-03).
export async function saveOffers(_: FormState, fd: FormData): Promise<FormState> {
  const locale = loc(fd);
  await requireUser(locale);
  const m = await getMembership();
  if (!m || !canEditOffers(m.role)) return { error: "genericError" };
  const paper = await hasOption(m.tenant.id, "print"); // sans l'option, le réglage du papier n'est pas touché
  const rows = [];
  for (const kind of offerKinds) {
    const active = fd.get(`active_${kind}`) === "on";
    const raw = fd.get(`price_${kind}`);
    const cents = parsePriceCents(raw);
    if (active && cents === null) return { error: "priceInvalid" };
    if (cents !== null || active) rows.push({ tenant_id: m.tenant.id, kind, price_cents: cents ?? 0, active, ...(paper && { print: fd.get(`print_${kind}`) === "on" }) });
  }
  if (!rows.some((r) => r.active && (r.kind === "month" || r.kind === "year"))) return { error: "needOne" };
  const vat = parseVat(fd.get("vat"));
  if (vat === undefined) return { error: "genericError" };
  const supabase = await createClient();
  const saved = await supabase.from("tenants").update({ vat_bps: vat }).eq("id", m.tenant.id);
  if (saved.error) return { error: "genericError" };
  const { error } = await supabase.from("offers").upsert(rows, { onConflict: "tenant_id,kind" });
  if (error) return { error: "genericError" };
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "offers.update", tgt: rows.map((r) => `${r.kind}:${r.price_cents}`).concat(`vat:${vat ?? "none"}`).join(",") });
  if (m.tenant.onboarding_step < 3) {
    await supabase.from("tenants").update({ onboarding_step: 3 }).eq("id", m.tenant.id);
    redirect(`/${locale}/onboarding`);
  }
  revalidatePath(`/${locale}/app/offers`);
  return { ok: true };
}
