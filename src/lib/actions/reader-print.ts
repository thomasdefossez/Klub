"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { storeAddress } from "@/lib/mailings";
import { parisDay } from "@/lib/options-rules";
import { validPause } from "@/lib/print-rules";
import { currentReader, readerUrls, siteBySlug } from "@/lib/reader-account";
import { loadPrint } from "@/lib/reader-print";
import { adminClient } from "@/lib/supabase/admin";
import { addressSchema, recipientSchema, uuidSchema } from "@/lib/validation";

// Papier, côté abonné : adresse, vacances, numéro non reçu. Chaque action relit la session et ne touche que l'abonné connecté.
export type PrintState = { error?: "fields" | "dates" | "failed" } | undefined;

async function context(fd: FormData) {
  const l = fd.get("locale");
  const locale = isLocale(l) ? l : defaultLocale;
  const site = await siteBySlug(fd.get("slug"));
  if (!site) return null;
  const { account } = await readerUrls(site, locale);
  const reader = await currentReader(site.tenantId);
  if (!reader) redirect(account); // session expirée : retour à la connexion
  const print = await loadPrint(site.tenantId, reader.id);
  return print && { tid: site.tenantId, id: reader.id, account, print };
}
type Context = NonNullable<Awaited<ReturnType<typeof context>>>;
const log = (c: Context, action: string) => adminClient().from("audit_log").insert({ tenant_id: c.tid, action, target: c.id } as never);

export async function saveReaderAddress(_: PrintState, fd: FormData): Promise<PrintState> {
  const c = await context(fd);
  if (!c) return { error: "failed" };
  const input = addressSchema.safeParse(Object.fromEntries(["line1", "line2", "postcode", "city", "country"].map((k) => [k, fd.get(k) ?? ""])));
  const name = recipientSchema.pipe(z.string().min(1)).safeParse(fd.get("recipient"));
  if (!input.success || !name.success) return { error: "fields" };
  try {
    await storeAddress(c.tid, c.id, input.data, name.data);
  } catch (e) {
    console.error("reader address", e instanceof Error ? e.message : "unknown");
    return { error: "failed" };
  }
  await log(c, "subscriber.self_address");
  redirect(`${c.account}?n=addressSaved`);
}

/** L'abonné reconnaît l'adresse proposée par la base officielle. */
export async function acceptProposal(_: PrintState, fd: FormData): Promise<PrintState> {
  const c = await context(fd);
  if (!c) return { error: "failed" };
  // La proposition vue doit être celle qui est en base
  const { data, error } = await adminClient().from("subscriber_addresses").update({ status: "ok", reason: "manual" } as never)
    .eq("subscriber_id", c.id).eq("tenant_id", c.tid).eq("status", "review").neq("reason", "returned").eq("std_line1", String(fd.get("seen") ?? "")).select("subscriber_id");
  if (error || !data?.length) return { error: "failed" };
  await log(c, "subscriber.self_address");
  redirect(`${c.account}?n=addressSaved`);
}

export async function pausePrint(_: PrintState, fd: FormData): Promise<PrintState> {
  const c = await context(fd);
  if (!c) return { error: "failed" };
  const v = z.object({ from: z.iso.date(), until: z.iso.date() }).safeParse({ from: fd.get("from"), until: fd.get("until") });
  if (!v.success || !validPause(v.data.from, v.data.until, parisDay(), c.print.pause?.from)) return { error: "dates" };
  return savePause(c, v.data.from, v.data.until);
}
export async function resumePrint(_: PrintState, fd: FormData): Promise<PrintState> {
  const c = await context(fd);
  return c ? savePause(c, null, null) : { error: "failed" };
}
async function savePause(c: Context, from: string | null, until: string | null): Promise<PrintState> {
  const { error } = await adminClient().from("subscribers").update({ print_pause_from: from, print_pause_until: until } as never).eq("id", c.id).eq("tenant_id", c.tid);
  if (error) return { error: "failed" };
  await log(c, from ? "subscriber.self_print_pause" : "subscriber.self_print_resume");
  redirect(`${c.account}?n=${from ? "pauseSaved" : "pauseEnded"}`);
}

export async function reportMissing(_: PrintState, fd: FormData): Promise<PrintState> {
  const c = await context(fd);
  const id = uuidSchema.safeParse(fd.get("id"));
  if (!c || !id.success) return { error: "failed" };
  // La base revérifie tout : son exemplaire, le délai, une seule fois
  const { data, error } = await adminClient().rpc("mailing_report", { p_tenant: c.tid, p_subscriber: c.id, p_line: id.data } as never);
  if (error || data !== true) return { error: "failed" };
  await log(c, "subscriber.self_print_missing");
  redirect(`${c.account}?n=reported`);
}
