"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isLocale } from "@/i18n/routing";
import { getMembership } from "@/lib/dal";
import { canDeliver, getDepot, getMapStops } from "@/lib/delivery";
import { locate, locateDepot, streets, walk, type Walk } from "@/lib/ign";
import { crow, shortTour, type Place } from "@/lib/tour";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

// Carte des tournées. Rôle et options vérifiés ici, puis par la base à chaque écriture.
async function context() {
  const m = await getMembership();
  if (!m || !(await canDeliver(m.tenant.id, m.role))) return null;
  return { tid: m.tenant.id, supabase: await createClient() };
}
const refresh = (locale: unknown) => { if (isLocale(locale)) revalidatePath(`/${locale}/app/mailings`, "layout"); };
const BATCH = 40;

/** Cherche la place des adresses qui n'en ont pas, par paquets. left : combien il en reste ; stuck : l'IGN ne répond pas. */
export async function locateStops(locale: string): Promise<{ left: number; stuck: boolean } | null> {
  const c = await context();
  if (!c) return null;
  const todo = (await getMapStops(c.tid)).filter((s) => s.geo === null);
  const batch = todo.slice(0, BATCH);
  const points: object[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (next < batch.length) {
      const s = batch[next++];
      const found = await locate(s);
      if (found) points.push({ id: s.subscriber_id, line1: s.line1, postcode: s.postcode, city: s.city, ...found });
      else next = batch.length; // indisponible : inutile d'insister
    }
  }));
  if (points.length) {
    const { error } = await c.supabase.rpc("delivery_locate", { p_tenant: c.tid, p_points: points });
    if (error) return null;
  }
  refresh(locale);
  return { left: todo.length - points.length, stuck: points.length < batch.length };
}

export type Calculated = { before: Walk; after: Walk; changed: boolean; previous: string[]; order: string[] };

/** Calcule un ordre court et l'enregistre, sauf s'il ne raccourcit pas le trajet. previous : de quoi revenir en arrière. */
export async function calculateTour(locale: string, carrier: string): Promise<Calculated | null> {
  const c = await context();
  if (!c || !uuidSchema.safeParse(carrier).success) return null;
  const [all, depot] = await Promise.all([getMapStops(c.tid), getDepot(c.tid)]);
  const stops = all.filter((s) => s.carrier_id === carrier);
  const seen = stops.filter((s) => s.lon !== null);
  if (seen.length < 2) return null;
  const start: Place[] = depot ? [[depot.lon, depot.lat]] : [];
  const places = seen.map((s): Place => [s.lon!, s.lat!]);
  // Par les rues quand l'IGN répond : deux abonnés voisins peuvent être séparés par une rivière ou une voie ferrée
  const order = shortTour((await streets([...places, ...start])) ?? crow(places, start[0]), !!depot);
  const same = order.every((p, i) => p === i);
  const before = await walk([...start, ...places]);
  const after = same ? before : await walk([...start, ...order.map((i) => places[i])]);
  const now = seen.map((s) => s.subscriber_id);
  const placed = stops.filter((s) => s.placed).map((s) => s.subscriber_id);
  // Jamais rangée : revenir en arrière la fixe par rue, sinon la carte la recalculerait aussitôt
  const previous = placed.length ? placed : stops.map((s) => s.subscriber_id);
  // Une partie des distances peut être estimée : l'ordre actuel peut rester meilleur
  const keep = same || (before.street && after.street && after.metres >= before.metres);
  if (keep && placed.length) return { before, after: before, changed: false, previous, order: now };
  const ids = keep ? now : order.map((i) => now[i]);
  const { error } = await c.supabase.rpc("delivery_order", { p_carrier: carrier, p_ids: ids });
  if (error) return null;
  refresh(locale);
  return keep ? { before, after: before, changed: false, previous, order: ids } : { before, after, changed: true, previous, order: ids };
}

export async function restoreTour(locale: string, carrier: string, ids: string[]): Promise<boolean> {
  const c = await context();
  const list = z.array(uuidSchema).max(20_000).safeParse(ids);
  if (!c || !uuidSchema.safeParse(carrier).success || !list.success) return false;
  const { error } = await c.supabase.rpc("delivery_order", { p_carrier: carrier, p_ids: list.data });
  refresh(locale);
  return !error;
}

export type DepotState = { error?: "unknown" | "unavailable" | "failed"; ok?: true } | undefined;

/** Point de départ des tournées. Vide : pas de dépôt. */
export async function saveDepot(_: DepotState, fd: FormData): Promise<DepotState> {
  const c = await context();
  const text = z.string().trim().max(200).safeParse(fd.get("address"));
  if (!c || !text.success) return { error: "failed" };
  if (!text.data) {
    const { error } = await c.supabase.from("delivery_depots").delete().eq("tenant_id", c.tid);
    if (error) return { error: "failed" };
  } else {
    const found = await locateDepot(text.data);
    if (typeof found === "string") return { error: found };
    const { error } = await c.supabase.from("delivery_depots").upsert({ tenant_id: c.tid, ...found });
    if (error) return { error: "failed" };
  }
  refresh(fd.get("locale"));
  return { ok: true };
}
