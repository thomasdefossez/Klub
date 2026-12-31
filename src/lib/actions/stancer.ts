"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { journeyMetadata } from "@/lib/activity";
import { getMembership, getUser } from "@/lib/dal";
import { env } from "@/lib/env";
import { isPeriod, OFFER_COLUMNS, type Offer } from "@/lib/offers";
import { hasOption } from "@/lib/options";
import { connectStancer, stancerLive, stancerOpen, stancerStatus } from "@/lib/stancer";
import { startSubscription, type Buyer } from "@/lib/stancer-billing";
import { readKey, sellable } from "@/lib/stancer-rules";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { addressSchema, emailSchema, uuidSchema } from "@/lib/validation";

export type StancerFormState = { ok?: true; error?: "ownerOnly" | "verify" | "format" | "public" | "modeTest" | "modeLive" | "refused" | "other" | "running" | "failed" } | undefined;

/** Seul le propriétaire touche à la clé : elle décide où va l'argent. */
async function owner() {
  const m = await getMembership();
  return m?.role === "owner" && (await stancerOpen()) ? m : null;
}
const refreshApp = (locale: FormDataEntryValue | null) => revalidatePath(`/${isLocale(locale) ? locale : defaultLocale}/app`, "layout");
const log = async (tenantId: string, act: string) => (await createClient()).rpc("log_action", { tid: tenantId, act, tgt: "stancer" });

export async function saveStancerKey(_: StancerFormState, fd: FormData): Promise<StancerFormState> {
  const [m, user] = await Promise.all([owner(), getUser()]);
  if (!m) return { error: "ownerOnly" };
  if (!user?.email_confirmed_at) return { error: "verify" };
  const k = readKey(fd.get("key"), stancerLive());
  if ("error" in k) return { error: k.error === "mode" ? (stancerLive() ? "modeLive" : "modeTest") : k.error };
  try {
    const r = await connectStancer(m.tenant.id, k.key);
    if (r !== "ok") return { error: r };
  } catch (e) {
    console.error("stancer connect failed", e instanceof Error ? e.message : "unknown"); // jamais la clé
    return { error: "failed" };
  }
  await log(m.tenant.id, "payments.stancer_on");
  refreshApp(fd.get("locale"));
  return { ok: true };
}

/** Par où passent les cartes des nouveaux abonnés : Stancer, ou Stripe comme avant. Les abonnés actuels ne changent pas. */
export async function toggleStancer(_: StancerFormState, fd: FormData): Promise<StancerFormState> {
  const m = await owner();
  if (!m) return { error: "ownerOnly" };
  const { error } = await adminClient().from("stancer_accounts").update({ enabled: fd.get("on") === "1" } as never).eq("tenant_id", m.tenant.id).eq("live", stancerLive());
  if (error) return { error: "failed" };
  refreshApp(fd.get("locale"));
}

/** Oublie la clé. Refusé tant que des abonnés paient par Stancer : plus aucune échéance ne partirait. */
export async function removeStancer(_: StancerFormState, fd: FormData): Promise<StancerFormState> {
  const m = await owner();
  if (!m) return { error: "ownerOnly" };
  const db = adminClient();
  const { count, error } = await db.from("stancer_subscriptions").select("id", { count: "exact", head: true }).eq("tenant_id", m.tenant.id).eq("live", stancerLive()).in("status", ["active", "late", "paused"]);
  if (error) return { error: "failed" };
  if (count) return { error: "running" };
  if ((await db.from("stancer_accounts").delete().eq("tenant_id", m.tenant.id).eq("live", stancerLive())).error) return { error: "failed" };
  await log(m.tenant.id, "payments.stancer_off");
  refreshApp(fd.get("locale"));
}

const FIELDS = ["first", "last", "email", "line1", "line2", "postcode", "city", "country"] as const;
export type BuyerValues = Record<(typeof FIELDS)[number], string>;
export type BuyerState = { error: "name" | "email" | "address" | "tooMany" | "unavailable" | "failed"; typed: BuyerValues } | undefined;
const nameSchema = z.string().trim().min(1).max(60);
const HOURLY = 8;

/**
 * Coordonnées d'un nouvel abonné, puis page de paiement de Stancer. L'offre et son prix sont TOUJOURS relus en base (PAY-03).
 * Jamais « vous êtes déjà abonné » : ce serait dire à n'importe qui à quoi une personne est abonnée.
 */
export async function subscribeWithStancer(_: BuyerState, fd: FormData): Promise<BuyerState> {
  const typed = Object.fromEntries(FIELDS.map((k) => [k, String(fd.get(k) ?? "").slice(0, 200)])) as BuyerValues;
  const fail = (error: NonNullable<BuyerState>["error"]): BuyerState => ({ error, typed });
  const l = fd.get("locale");
  const locale = isLocale(l) ? l : defaultLocale;
  const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60).safeParse(fd.get("slug"));
  const offerId = uuidSchema.safeParse(fd.get("offer"));
  if (!slug.success || !offerId.success) return fail("unavailable");
  const first = nameSchema.safeParse(typed.first), last = nameSchema.safeParse(typed.last), email = emailSchema.safeParse(typed.email);
  if (!first.success || !last.success) return fail("name");
  if (!email.success) return fail("email");
  const db = adminClient();
  let url: string;
  try {
    const { data: t } = await db.from("tenants").select("id, name, slug, suspended_at").eq("slug", slug.data).maybeSingle();
    const tenant = t as { id: string; name: string; slug: string; suspended_at: string | null } | null;
    if (!tenant || tenant.suspended_at) return fail("unavailable");
    const [status, open, { data: off }, { data: dom }, { count }] = await Promise.all([
      stancerStatus(tenant.id),
      stancerOpen(),
      db.from("offers").select(OFFER_COLUMNS).eq("tenant_id", tenant.id).eq("id", offerId.data).maybeSingle(),
      db.from("custom_domains").select("hostname").eq("tenant_id", tenant.id).eq("verified", true).eq("dns_ok", true).maybeSingle(),
      db.from("stancer_subscriptions").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("email", email.data).gt("created_at", new Date(Date.now() - 36e5).toISOString()),
    ]);
    const offer = off as unknown as Offer | null;
    if (!open || !status?.ready || !offer?.active || !isPeriod(offer.kind) || !sellable(offer)) return fail("unavailable");
    if ((count ?? 0) >= HOURLY) return fail("tooMany");
    let address: Buyer["address"] = null;
    if (offer.print && (await hasOption(tenant.id, "print"))) {
      const a = addressSchema.safeParse(typed);
      if (!a.success) return fail("address");
      address = { ...a.data, recipient: `${first.data} ${last.data}`.slice(0, 80) };
    }
    const host = (dom as { hostname: string } | null)?.hostname;
    const base = host ? `https://${host}/${locale}` : `${env().NEXT_PUBLIC_SITE_URL}/${locale}/s/${tenant.slug}`;
    url = await startSubscription({ tenant, offer, buyer: { email: email.data, first: first.data, last: last.data, address }, journey: journeyMetadata(fd, (await headers()).get("user-agent")), locale, base });
  } catch (e) {
    console.error("stancer checkout failed", e instanceof Error ? e.message : "unknown"); // jamais l'identité de la personne
    return fail("failed");
  }
  redirect(url);
}
