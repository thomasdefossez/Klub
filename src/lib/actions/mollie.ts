"use server";
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { journeyMetadata } from "@/lib/activity";
import { getMembership, getUser } from "@/lib/dal";
import { env } from "@/lib/env";
import { mollieAuthorizeUrl, mollieOpen, mollieState, sellerOf } from "@/lib/mollie";
import { startSubscription, type Buyer } from "@/lib/mollie-billing";
import { MOLLIE_COOKIE } from "@/lib/mollie-cookie";
import { isPeriod, OFFER_COLUMNS, type Offer } from "@/lib/offers";
import { hasOption } from "@/lib/options";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { stripeLive } from "@/lib/server-env";
import { addressSchema, emailSchema, uuidSchema } from "@/lib/validation";

export type MollieLinkState = { error: "ownerOnly" | "verify" | "failed" } | undefined;

/** Envoie le propriétaire chez Mollie, où il donne son accord (et crée son compte s'il n'en a pas). */
export async function linkMollie(_: MollieLinkState, fd: FormData): Promise<MollieLinkState> {
  const locale = fd.get("locale");
  const [m, user] = await Promise.all([getMembership(), getUser()]);
  if (m?.role !== "owner") return { error: "ownerOnly" };
  if (!user?.email_confirmed_at) return { error: "verify" };
  if (!isLocale(locale) || !(await mollieOpen())) return { error: "failed" };
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set(MOLLIE_COOKIE, [state, m.tenant.id, locale, fd.get("from") === "onboarding" ? "onboarding" : "account"].join("."), {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/mollie", maxAge: 3600, // le temps de créer un compte là-bas
  });
  redirect(mollieAuthorizeUrl(state));
}

/** Choisit chez qui arrivent les nouveaux abonnés. Les abonnés actuels ne bougent pas. */
export async function chooseProvider(_: MollieLinkState, fd: FormData): Promise<MollieLinkState> {
  const locale = fd.get("locale");
  const to = fd.get("to");
  const m = await getMembership();
  if (m?.role !== "owner") return { error: "ownerOnly" };
  if (!isLocale(locale) || (to !== "stripe" && to !== "mollie")) return { error: "failed" };
  const db = adminClient();
  if (to === "mollie") {
    if (!(await mollieState(m.tenant.id))?.ready) return { error: "failed" };
  } else {
    const { data } = await db.from("stripe_accounts").select("charges_enabled").eq("tenant_id", m.tenant.id).eq("livemode", stripeLive()).maybeSingle();
    if (!(data as { charges_enabled: boolean } | null)?.charges_enabled) return { error: "failed" };
  }
  const { error } = await db.from("tenants").update({ pay_provider: to } as never).eq("id", m.tenant.id);
  if (error) return { error: "failed" };
  await (await createClient()).rpc("log_action", { tid: m.tenant.id, act: "payments.provider", tgt: to });
  revalidatePath(`/${locale}/app`, "layout");
}

const FIELDS = ["first", "last", "email", "line1", "line2", "postcode", "city", "country"] as const;
export type BuyerValues = Record<(typeof FIELDS)[number], string>;
export type BuyerState = { error: "name" | "email" | "address" | "tooMany" | "unavailable" | "failed"; typed: BuyerValues } | undefined;
const nameSchema = z.string().trim().min(1).max(60);
const HOURLY = 8;

/**
 * Coordonnées d'un nouvel abonné, puis page de paiement de Mollie. L'offre et son prix sont TOUJOURS relus en base (PAY-03).
 * Jamais « vous êtes déjà abonné » : ce serait dire à n'importe qui à quoi une personne est abonnée.
 */
export async function subscribeWithMollie(_: BuyerState, fd: FormData): Promise<BuyerState> {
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
    const [seller, { data: off }, { data: dom }, { count }] = await Promise.all([
      sellerOf(tenant.id),
      db.from("offers").select(OFFER_COLUMNS).eq("tenant_id", tenant.id).eq("id", offerId.data).maybeSingle(),
      db.from("custom_domains").select("hostname").eq("tenant_id", tenant.id).eq("verified", true).eq("dns_ok", true).maybeSingle(),
      db.from("mollie_subscriptions").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("email", email.data).gt("created_at", new Date(Date.now() - 36e5).toISOString()),
    ]);
    const offer = off as Offer | null;
    if (seller.provider !== "mollie" || !seller.open || !offer?.active || !isPeriod(offer.kind) || offer.price_cents <= 0) return fail("unavailable");
    if ((count ?? 0) >= HOURLY) return fail("tooMany");
    let address: Buyer["address"] = null;
    if (offer.print && (await hasOption(tenant.id, "print"))) {
      const a = addressSchema.safeParse(typed);
      if (!a.success) return fail("address");
      address = { ...a.data, recipient: `${first.data} ${last.data}`.slice(0, 80) };
    }
    const host = (dom as { hostname: string } | null)?.hostname;
    const base = host ? `https://${host}/${locale}` : `${env().NEXT_PUBLIC_SITE_URL}/${locale}/s/${tenant.slug}`;
    url = await startSubscription({ tenant, offer, buyer: { email: email.data, first: first.data, last: last.data, address }, journey: journeyMetadata(fd), locale, base });
  } catch (e) {
    console.error("mollie checkout failed", e instanceof Error ? e.message : "unknown"); // jamais l'identité de la personne
    return fail("failed");
  }
  redirect(url);
}
