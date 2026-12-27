"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, getMembership } from "@/lib/dal";
import { parsePostcodes, parseRate } from "@/lib/delivery-rules";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

export type DeliveryState = { error?: "name" | "postcodes" | "rate" | "taken" | "closed" | "failed"; ok?: true } | undefined;

// Rôle vérifié ici ; la base revérifie le rôle et les deux options à chaque écriture.
async function context(fd: FormData) {
  const locale = fd.get("locale");
  const m = await getMembership();
  if (!isLocale(locale) || !m || !canEditSubscribers(m.role)) return null;
  return { locale, tid: m.tenant.id, base: `/${locale}/app/mailings/carriers`, supabase: await createClient() };
}
const id = (fd: FormData, k: string) => { const v = uuidSchema.safeParse(fd.get(k)); return v.success ? v.data : null; };
const str = (fd: FormData, k: string) => { const v = fd.get(k); return typeof v === "string" ? v.slice(0, 1000) : ""; };
const refresh = (locale: string) => revalidatePath(`/${locale}/app`, "layout");
const failure = (e: { message: string }): DeliveryState => ({ error: e.message === "closed" ? "closed" : e.message === "taken" ? "taken" : "failed" });

/** Crée un porteur, ou enregistre ses réglages si « id » est présent. */
export async function saveCarrier(_: DeliveryState, fd: FormData): Promise<DeliveryState> {
  const c = await context(fd);
  if (!c) return { error: "failed" };
  const name = z.string().trim().min(1).max(80).safeParse(fd.get("name"));
  if (!name.success) return { error: "name" };
  const postcodes = parsePostcodes(str(fd, "postcodes"));
  if (!postcodes) return { error: "postcodes" };
  const rate_mills = parseRate(str(fd, "rate"));
  if (rate_mills === null) return { error: "rate" };
  const row = { name: name.data, postcodes, rate_mills };
  if (fd.has("id")) {
    const carrier = id(fd, "id");
    if (!carrier) return { error: "failed" };
    const { data, error } = await c.supabase.from("carriers").update(row).eq("id", carrier).eq("tenant_id", c.tid).select("id");
    if (error) return failure(error);
    if (!data.length) return { error: "failed" };
    refresh(c.locale);
    return { ok: true };
  }
  const { data, error } = await c.supabase.from("carriers").insert({ tenant_id: c.tid, ...row }).select("id").single();
  if (error) return failure(error);
  refresh(c.locale);
  redirect(`${c.base}/${data.id}`);
}

export async function removeCarrier(_: DeliveryState, fd: FormData): Promise<DeliveryState> {
  const c = await context(fd);
  const carrier = id(fd, "id");
  if (!c || !carrier) return { error: "failed" };
  const { error } = await c.supabase.rpc("carrier_remove", { p_carrier: carrier });
  if (error) return failure(error);
  refresh(c.locale);
  redirect(c.base);
}

/** Qui sert l'abonné (« auto », « post », un porteur, ou « keep » : inchangé) et, si « stop » est rempli, son rang dans la tournée. */
export async function placeStop(_: DeliveryState, fd: FormData): Promise<DeliveryState> {
  const c = await context(fd);
  const subscriber = id(fd, "subscriber");
  const how = z.union([z.enum(["auto", "post", "keep"]), uuidSchema]).safeParse(fd.get("how"));
  const stop = z.union([z.literal("").transform(() => null), z.coerce.number().int().min(1).max(9999)]).safeParse(fd.get("stop") ?? "");
  if (!c || !subscriber || !how.success || !stop.success) return { error: "failed" };
  const byHand = uuidSchema.safeParse(how.data).success;
  const { error } = await c.supabase.rpc("delivery_place", { p_subscriber: subscriber, p_how: byHand ? "carrier" : how.data, p_carrier: byHand ? how.data : null, p_stop: stop.data });
  if (error) return failure(error);
  refresh(c.locale);
  return { ok: true };
}

export async function markMissed(_: DeliveryState, fd: FormData): Promise<DeliveryState> {
  const c = await context(fd);
  const line = id(fd, "id");
  if (!c || !line) return { error: "failed" };
  const { error } = await c.supabase.rpc("delivery_missed", { p_line: line, p_missed: fd.get("missed") === "1" });
  if (error) return failure(error);
  refresh(c.locale);
}

export async function replaceCarrier(_: DeliveryState, fd: FormData): Promise<DeliveryState> {
  const c = await context(fd);
  const [mailing, sector, carrier] = [id(fd, "mailing"), id(fd, "sector"), id(fd, "carrier")];
  if (!c || !mailing || !sector || !carrier) return { error: "failed" };
  const { error } = await c.supabase.rpc("round_carrier", { p_mailing: mailing, p_sector: sector, p_carrier: carrier });
  if (error) return failure(error);
  refresh(c.locale);
  return { ok: true };
}

export async function closeStatement(_: DeliveryState, fd: FormData): Promise<DeliveryState> {
  const c = await context(fd);
  const carrier = id(fd, "id");
  const month = z.iso.date().safeParse(fd.get("month"));
  if (!c || !carrier || !month.success) return { error: "failed" };
  const { error } = await c.supabase.rpc("statement_close", { p_carrier: carrier, p_month: month.data, p_closed: fd.get("closed") === "1" });
  if (error) return failure(error);
  refresh(c.locale);
}
