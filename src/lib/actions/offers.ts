"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getMembership, requireUser, canEditOffers } from "@/lib/dal";
import { isLocale, defaultLocale } from "@/i18n/routing";
import { hasOption } from "@/lib/options";
import { isPeriod, isPrintBy, offerError, PERK_MAX, PERKS, type OfferError } from "@/lib/offers";
import { isGesture, type RetentionSettings } from "@/lib/retention-rules";
import { parsePriceCents, uuidSchema } from "@/lib/validation";
import { parseVat } from "@/lib/vat-rules";

export type OfferState = { error: OfferError | "failed" } | undefined;
export type VatState = { ok?: boolean; error?: boolean } | undefined;

// Le rôle est vérifié ici, puis par la base (RLS) à chaque écriture.
async function context(fd: FormData) {
  const l = fd.get("locale");
  const locale = isLocale(l) ? l : defaultLocale;
  await requireUser(locale);
  const m = await getMembership();
  return m && canEditOffers(m.role) ? { locale, tid: m.tenant.id, page: `/${locale}/app/offers`, supabase: await createClient() } : null;
}
const text = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim().replace(/\s+/g, " ");

/** Crée une offre (sans id) ou la modifie. Le prix vient du formulaire : il est validé ici, puis par les contraintes de la base (PAY-03). */
export async function saveOffer(_: OfferState, fd: FormData): Promise<OfferState> {
  const c = await context(fd);
  const kind = fd.get("kind");
  if (!c || !isPeriod(kind)) return { error: "failed" };
  const id = uuidSchema.safeParse(fd.get("id"));
  if (fd.get("id") && !id.success) return { error: "failed" };

  const name = text(fd, "name");
  const price = parsePriceCents(fd.get("price"));
  const intro = fd.get("intro") === "on" ? { price: parsePriceCents(fd.get("intro_price")), periods: Number(fd.get("intro_periods")) } : null;
  const error = offerError({ kind, name, price, intro });
  if (error) return { error };
  const t = await getTranslations({ locale: c.locale, namespace: "offer" });
  const by = fd.get("print_by"); // absent sans papier ou sans portage : le réglage n'est pas touché
  const values = {
    name: name === t(kind) ? null : name, // nom d'origine : il reste traduit pour chaque lecteur
    price_cents: price!,
    intro_price_cents: intro?.price ?? null,
    intro_periods: intro?.periods ?? null,
    perks: Array.from({ length: PERKS }, (_, n) => text(fd, `perk_${n}`).slice(0, PERK_MAX)).filter(Boolean),
    link_only: fd.get("link_only") === "on",
    ...((await hasOption(c.tid, "print")) && { print: fd.get("print") === "on" }), // sans l'option, le réglage du papier n'est pas touché
    ...(isPrintBy(by) && (await hasOption(c.tid, "delivery")) && { print_by: by }),
  };
  const offers = c.supabase.from("offers");
  const { data, error: failed } = id.success
    ? await offers.update(values).eq("id", id.data).eq("tenant_id", c.tid).eq("kind", kind).select("id").maybeSingle()
    : await offers.insert({ ...values, tenant_id: c.tid, kind, active: true }).select("id").maybeSingle();
  if (failed || !data) return { error: "failed" };
  await c.supabase.rpc("log_action", { tid: c.tid, act: id.success ? "offers.update" : "offers.create", tgt: `${data.id}:${kind}:${price}` });
  revalidatePath(c.page);
  redirect(`${c.page}?done=1`);
}

/** Retire une offre de la vente, ou l'y remet. Ses abonnés ne sont pas touchés. */
export async function setOfferActive(fd: FormData) {
  const c = await context(fd);
  const id = uuidSchema.safeParse(fd.get("id"));
  if (!c || !id.success) return;
  const active = fd.get("active") === "1";
  const { data } = await c.supabase.from("offers").update({ active }).eq("id", id.data).eq("tenant_id", c.tid).select("id").maybeSingle();
  if (data) await c.supabase.rpc("log_action", { tid: c.tid, act: active ? "offers.restore" : "offers.withdraw", tgt: id.data });
  revalidatePath(c.page);
}

export async function saveVat(_: VatState, fd: FormData): Promise<VatState> {
  const c = await context(fd);
  const vat = parseVat(fd.get("vat"));
  if (!c || vat === undefined) return { error: true };
  const { error } = await c.supabase.from("tenants").update({ vat_bps: vat }).eq("id", c.tid);
  if (error) return { error: true };
  await c.supabase.rpc("log_action", { tid: c.tid, act: "offers.vat", tgt: `vat:${vat ?? "none"}` });
  revalidatePath(c.page);
  return { ok: true };
}

export type RetentionState = { ok?: boolean; error?: "offer" | "failed" } | undefined;
/** Ce qu'on propose à un abonné qui résilie, raison par raison. */
export async function saveRetention(_: RetentionState, fd: FormData): Promise<RetentionState> {
  const c = await context(fd);
  if (!c) return { error: "failed" };
  const [on_price, on_time, on_content, on_other] = ["on_price", "on_time", "on_content", "on_other"].map((k) => fd.get(k));
  const offer = uuidSchema.safeParse(fd.get("offer_id"));
  if (!isGesture(on_price) || !isGesture(on_time) || !isGesture(on_content) || !isGesture(on_other)) return { error: "failed" };
  const values: RetentionSettings = { enabled: fd.get("enabled") === "on", on_price, on_time, on_content, on_other, offer_id: offer.success ? offer.data : null };
  if (values.enabled && !values.offer_id && [on_price, on_time, on_content, on_other].includes("cheaper")) return { error: "offer" };
  // La base refuse l'offre d'un autre média
  const { error } = await c.supabase.from("retention_settings").upsert({ ...values, tenant_id: c.tid, updated_at: new Date().toISOString() });
  if (error) return { error: "failed" };
  await c.supabase.rpc("log_action", { tid: c.tid, act: values.enabled ? "retention.on" : "retention.off", tgt: null });
  revalidatePath(c.page);
  return { ok: true };
}
