"use server";
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isLocale } from "@/i18n/routing";
import { parseCompanyIds } from "@/lib/company-ids";
import { canEditSubscribers, canManageTeam, getMembership, getUser } from "@/lib/dal";
import { buildInvoice, frenchVat, isDay, parseAmount, parseEAddress, parseIban, parsePrefix, vatCents } from "@/lib/einvoice-rules";
import { parisDay } from "@/lib/options-rules";
import { createClient } from "@/lib/supabase/server";
import { authorizeUrl, disconnect, markPaid, NotConnected, sendInvoice, superpdpOpen, syncInvoices } from "@/lib/superpdp";
import { SUPERPDP_COOKIE } from "@/lib/superpdp-cookie";
import { uuidSchema } from "@/lib/validation";
import type { VatBps } from "@/lib/vat-rules";

export type LinkState = { error: "failed" } | undefined;

/** Envoie le propriétaire chez Super PDP, où il donne son accord. */
export async function connectSuperPdp(_: LinkState, fd: FormData): Promise<LinkState> {
  const locale = fd.get("locale");
  const [m, user] = await Promise.all([getMembership(), getUser()]);
  if (!isLocale(locale) || m?.role !== "owner" || !(await superpdpOpen())) return { error: "failed" };
  const supabase = await createClient();
  const { data } = await supabase.from("tenants").select("siren").eq("id", m.tenant.id).maybeSingle();
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  (await cookies()).set(SUPERPDP_COOKIE, [state, verifier, m.tenant.id, locale].join("."), {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/superpdp", maxAge: 3600, // le temps de créer un compte là-bas
  });
  redirect(authorizeUrl({ state, verifier, email: user?.email, siren: data?.siren as string | null }));
}

export async function disconnectSuperPdp(_: LinkState, fd: FormData): Promise<LinkState> {
  const locale = fd.get("locale");
  const m = await getMembership();
  if (!isLocale(locale) || m?.role !== "owner") return { error: "failed" };
  try {
    await disconnect(m.tenant.id);
  } catch {
    return { error: "failed" };
  }
  const supabase = await createClient();
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "superpdp.disconnect", tgt: null });
  revalidatePath(`/${locale}/app`, "layout");
}

const FIELDS = ["name", "siren", "address", "line1", "postcode", "city", "label", "from", "to", "amount", "due"] as const;
export type InvoiceValues = Record<(typeof FIELDS)[number], string>;
export type InvoiceError = "name" | "siren" | "address" | "place" | "label" | "period" | "amount" | "due" | "iban" | "vat" | "busy" | "sent" | "uncertain" | "refused" | "prefix" | "link" | "failed";
export type InvoiceState = { ok?: string; error?: InvoiceError; detail?: string; typed?: InvoiceValues } | undefined;

const line = (max: number) => z.string().trim().min(1).max(max);

/** Envoie une facture au payeur professionnel d'un abonné. */
export async function sendEInvoice(_: InvoiceState, fd: FormData): Promise<InvoiceState> {
  const typed = Object.fromEntries(FIELDS.map((k) => [k, String(fd.get(k) ?? "").slice(0, 200).trim()])) as InvoiceValues;
  const fail = (error: InvoiceError, detail?: string): InvoiceState => ({ error, detail, typed });
  const locale = fd.get("locale");
  const m = await getMembership();
  const id = uuidSchema.safeParse(fd.get("id"));
  const sub = uuidSchema.safeParse(fd.get("subscriber"));
  if (!isLocale(locale) || !m || !canEditSubscribers(m.role) || !id.success || !sub.success) return fail("failed");
  const supabase = await createClient();
  const [{ data: c }, { data: t }, { data: s }] = await Promise.all([
    supabase.from("superpdp_connections").select("sandbox, broken").eq("tenant_id", m.tenant.id).maybeSingle(),
    supabase.from("tenants").select("vat_bps, vat_number, einvoice_iban").eq("id", m.tenant.id).maybeSingle(),
    supabase.from("subscribers").select("vat_number, payer_id, payers(vat_number)").eq("id", sub.data).eq("tenant_id", m.tenant.id).maybeSingle(),
  ]);
  if (!c || c.broken) return fail("link");
  if (!s || !t) return fail("failed");
  if (t.vat_bps === null) return fail("vat");

  // Les entreprises fictives du bac à sable ont des numéros inventés (000000001) : la clé n'y est pas vérifiée
  const digits = typed.siren.replace(/[\s.\u00a0-]/g, "");
  const checked = parseCompanyIds(digits, "", "siret");
  const siren = c.sandbox ? (/^\d{9}(\d{5})?$/.test(digits) ? digits : "") : "ok" in checked ? checked.ok.siren : "";
  const address = parseEAddress(typed.address || siren.slice(0, 9));
  const netCents = parseAmount(typed.amount);
  // Fixé dans Mon compte par le propriétaire ou un admin : jamais pris dans le formulaire
  const iban = parseIban((t.einvoice_iban as string | null) ?? "");
  if (!line(80).safeParse(typed.name).success) return fail("name");
  if (!siren) return fail("siren");
  if (!address || (!c.sandbox && !address.startsWith(siren.slice(0, 9)))) return fail("address");
  if (![line(120).safeParse(typed.line1), line(60).safeParse(typed.city)].every((r) => r.success) || !/^\d{5}$/.test(typed.postcode)) return fail("place");
  if (!line(120).safeParse(typed.label).success) return fail("label");
  if ((typed.from || typed.to) && !(isDay(typed.from) && isDay(typed.to) && typed.from <= typed.to)) return fail("period");
  if (!netCents) return fail("amount");
  if (!isDay(typed.due) || typed.due < parisDay()) return fail("due");
  if (!iban) return fail("iban");

  const vat = t.vat_bps as VatBps;
  const payer = (Array.isArray(s.payers) ? s.payers[0] : s.payers) as { vat_number: string | null } | null;
  const buyerVat = (s.payer_id ? payer?.vat_number : s.vat_number) ?? "";
  try {
    const r = await sendInvoice({
      id: id.data, tenantId: m.tenant.id, subscriberId: sub.data, buyerName: typed.name, totalCents: netCents + vatCents(netCents, vat), iban, dueOn: typed.due,
      build: (seller, number, issuedOn, sellerAddress) => buildInvoice({
        number, issuedOn, dueOn: typed.due, label: typed.label, netCents, vat, iban, ...(typed.from && { from: typed.from, to: typed.to }),
        seller: {
          name: seller.company_name, siren: seller.company_number, line1: seller.address, postcode: seller.postcode, city: seller.city,
          vat: t.vat_number?.endsWith(seller.company_number) ? t.vat_number : frenchVat(seller.company_number),
        },
        buyer: { name: typed.name, siren, line1: typed.line1, postcode: typed.postcode, city: typed.city, address, vat: buyerVat },
      }, sellerAddress),
    });
    if ("error" in r) return fail(r.error, "detail" in r ? r.detail.slice(0, 400) : undefined);
    await supabase.rpc("log_action", { tid: m.tenant.id, act: "einvoice.sent", tgt: r.ok });
    revalidatePath(`/${locale}/app/subscribers`, "layout");
    return { ok: r.ok };
  } catch (e) {
    if (e instanceof NotConnected) return fail("link");
    console.error("superpdp: invoice not sent", e instanceof Error ? e.message : "unknown");
    return fail("failed");
  }
}

export type FollowState = { error: "link" | "failed" } | undefined;
/** Relit l'état des factures, ou déclare le paiement de l'une d'elles (champ invoice). */
export async function followEInvoices(_: FollowState, fd: FormData): Promise<FollowState> {
  const locale = fd.get("locale");
  const m = await getMembership();
  if (!isLocale(locale) || !m || !canEditSubscribers(m.role)) return { error: "failed" };
  try {
    if (fd.has("invoice")) {
      const id = uuidSchema.safeParse(fd.get("invoice"));
      if (!id.success || !(await markPaid(m.tenant.id, id.data))) return { error: "failed" };
      const supabase = await createClient();
      await supabase.rpc("log_action", { tid: m.tenant.id, act: "einvoice.paid", tgt: id.data });
    } else await syncInvoices(m.tenant.id);
  } catch (e) {
    console.error("superpdp: follow-up failed", e instanceof Error ? e.message : "unknown");
    return { error: e instanceof NotConnected ? "link" : "failed" };
  }
  revalidatePath(`/${locale}/app/subscribers`, "layout");
}

export type IbanState = { ok?: true; error?: "iban" | "failed"; typed?: string } | undefined;

/** IBAN inscrit sur toutes les factures électroniques du média. Propriétaire ou admin seulement, vérifié ici ET par la RLS. */
export async function saveEInvoiceIban(_: IbanState, fd: FormData): Promise<IbanState> {
  const locale = fd.get("locale");
  const typed = String(fd.get("iban") ?? "").slice(0, 60);
  const m = await getMembership();
  if (!isLocale(locale) || !m || !canManageTeam(m.role)) return { error: "failed", typed };
  const iban = parseIban(typed);
  if (!iban) return { error: "iban", typed };
  const supabase = await createClient();
  const { data, error } = await supabase.from("tenants").update({ einvoice_iban: iban } as never).eq("id", m.tenant.id).select("id");
  if (error || !data?.length) return { error: "failed", typed };
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "einvoice.iban", tgt: `…${iban.slice(-4)}` });
  revalidatePath(`/${locale}/app`, "layout");
  return { ok: true };
}

export type PrefixState = { ok?: true; error?: "format" | "taken" | "locked" | "failed"; typed?: string } | undefined;

/** Préfixe des numéros de facture. Propriétaire ou admin seulement ; la base refuse tout changement après la première vraie facture. */
export async function saveEInvoicePrefix(_: PrefixState, fd: FormData): Promise<PrefixState> {
  const locale = fd.get("locale");
  const typed = String(fd.get("prefix") ?? "").slice(0, 20);
  const m = await getMembership();
  if (!isLocale(locale) || !m || !canManageTeam(m.role)) return { error: "failed", typed };
  const prefix = parsePrefix(typed);
  if (!prefix) return { error: "format", typed };
  const supabase = await createClient();
  const { data, error } = await supabase.from("tenants").update({ einvoice_prefix: prefix } as never).eq("id", m.tenant.id).select("id");
  if (error?.message.includes("prefix locked")) return { error: "locked", typed };
  if (error?.message.includes("prefix taken")) return { error: "taken", typed };
  if (error || !data?.length) return { error: "failed", typed };
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "einvoice.prefix", tgt: prefix });
  revalidatePath(`/${locale}/app`, "layout");
  return { ok: true };
}
