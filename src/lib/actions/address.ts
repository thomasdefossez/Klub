"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canEditSubscribers, getMembership } from "@/lib/dal";
import { isLocale } from "@/i18n/routing";
import { checkAddress } from "@/lib/address";
import { addressSchema, recipientSchema, uuidSchema } from "@/lib/validation";

export type AddressState = { ok?: true; error?: "fields" | "failed" } | undefined;

// Rôle vérifié ici ET par la RLS. Le journal garde l'action, jamais l'adresse.
async function context(fd: FormData) {
  const id = uuidSchema.safeParse(fd.get("id"));
  const locale = fd.get("locale");
  if (!id.success || !isLocale(locale)) return null;
  const m = await getMembership();
  if (!m || !canEditSubscribers(m.role)) return null;
  return { id: id.data, tid: m.tenant.id, path: `/${locale}/app/subscribers/${id.data}`, supabase: await createClient() };
}

// Enregistre l'adresse saisie et la vérifie aussitôt. Service indisponible : l'adresse est gardée, « non vérifiée ».
export async function saveAddress(_: AddressState, fd: FormData): Promise<AddressState> {
  const c = await context(fd);
  if (!c) return { error: "failed" };
  const input = addressSchema.safeParse(Object.fromEntries(["line1", "line2", "postcode", "city", "country"].map((k) => [k, fd.get(k) ?? ""])));
  // Champ présent avec l'option « Envois papier » seulement ; vide : on reprend le nom de l'abonné
  const name = fd.has("recipient") ? recipientSchema.safeParse(fd.get("recipient")) : null;
  if (!input.success || name?.success === false) return { error: "fields" };
  const check = await checkAddress(input.data);
  const { error } = await c.supabase.from("subscriber_addresses").upsert({
    subscriber_id: c.id, tenant_id: c.tid, ...input.data, ...check, ...(name && { recipient: name.data || null }), checked_at: new Date().toISOString(),
  });
  if (error) return { error: "failed" };
  await c.supabase.rpc("log_action", { tid: c.tid, act: "address.save", tgt: c.id });
  revalidatePath(c.path);
  return { ok: true };
}

// « À confirmer » : l'équipe tranche, soit pour la proposition, soit pour sa propre saisie.
export async function confirmAddress(_: AddressState, fd: FormData): Promise<AddressState> {
  const c = await context(fd);
  if (!c) return { error: "failed" };
  const keep = fd.get("use") === "entered";
  let q = c.supabase.from("subscriber_addresses")
    .update({ status: "ok", reason: "manual", ...(keep ? { std_line1: null, std_postcode: null, std_city: null, insee: null, score: null } : {}) })
    .eq("subscriber_id", c.id).eq("tenant_id", c.tid).neq("status", "ok");
  if (!keep) q = q.not("std_line1", "is", null);
  const { data, error } = await q.select("subscriber_id");
  if (error || !data?.length) return { error: "failed" };
  await c.supabase.rpc("log_action", { tid: c.tid, act: "address.confirm", tgt: c.id });
  revalidatePath(c.path);
  return { ok: true };
}

export async function deleteAddress(_: AddressState, fd: FormData): Promise<AddressState> {
  const c = await context(fd);
  if (!c) return { error: "failed" };
  const { data, error } = await c.supabase.from("subscriber_addresses").delete().eq("subscriber_id", c.id).eq("tenant_id", c.tid).select("subscriber_id");
  if (error) return { error: "failed" };
  if (data?.length) await c.supabase.rpc("log_action", { tid: c.tid, act: "address.delete", tgt: c.id });
  revalidatePath(c.path);
  return { ok: true };
}
