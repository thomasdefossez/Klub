"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { journeyMetadata } from "@/lib/activity";
import { getMembership, getUser } from "@/lib/dal";
import { env } from "@/lib/env";
import { isPeriod, OFFER_COLUMNS, type Offer } from "@/lib/offers";
import { hasOption } from "@/lib/options";
import { connectPayPal, paypalLive, paypalOpen, paypalStatus } from "@/lib/paypal";
import { startSubscription } from "@/lib/paypal-billing";
import { cleanKey } from "@/lib/paypal-rules";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { CheckoutState } from "@/lib/actions/checkout";

const input = z.object({ slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60), offer: z.uuid() });

/** Un visiteur choisit PayPal. Comme pour la carte, l'offre et son prix sont TOUJOURS relus en base (PAY-03). */
export async function startPayPal(_: CheckoutState, fd: FormData): Promise<CheckoutState> {
  const l = fd.get("locale");
  const locale = isLocale(l) ? l : defaultLocale;
  const parsed = input.safeParse({ slug: fd.get("slug"), offer: fd.get("offer") });
  if (!parsed.success) return { error: "unavailable" };
  const db = adminClient();
  let url: string;
  try {
    const { data: t } = await db.from("tenants").select("id, name, slug, locale, suspended_at, vat_bps").eq("slug", parsed.data.slug).maybeSingle();
    const tenant = t as { id: string; name: string; slug: string; locale: string; suspended_at: string | null; vat_bps: number | null } | null;
    if (!tenant || tenant.suspended_at) return { error: "unavailable" };
    const [status, open, { data: off }, { data: dom }] = await Promise.all([
      paypalStatus(tenant.id),
      paypalOpen(),
      db.from("offers").select(OFFER_COLUMNS).eq("tenant_id", tenant.id).eq("id", parsed.data.offer).maybeSingle(),
      db.from("custom_domains").select("hostname").eq("tenant_id", tenant.id).eq("verified", true).eq("dns_ok", true).maybeSingle(),
    ]);
    const offer = off as unknown as Offer | null;
    if (!open || !status?.ready || !offer?.active || !isPeriod(offer.kind) || offer.price_cents <= 0) return { error: "unavailable" };
    const host = (dom as { hostname: string } | null)?.hostname;
    const base = host ? `https://${host}/${locale}` : `${env().NEXT_PUBLIC_SITE_URL}/${locale}/s/${tenant.slug}`;
    const paper = offer.print && (await hasOption(tenant.id, "print"));
    url = await startSubscription({ tenant, offer, paper, journey: journeyMetadata(fd, (await headers()).get("user-agent")), locale, base });
  } catch (e) {
    console.error("paypal checkout failed", e instanceof Error ? e.message : "unknown");
    return { error: "genericError" };
  }
  redirect(url);
}

export type PayPalFormState = { ok?: true; error?: "ownerOnly" | "verify" | "format" | "refused" | "noSubscriptions" | "other" | "running" | "failed" } | undefined;

/** Seul le propriétaire touche aux clés : elles décident où va l'argent. */
async function owner() {
  const m = await getMembership();
  return m?.role === "owner" && (await paypalOpen()) ? m : null;
}
const refreshApp = (locale: FormDataEntryValue | null) => revalidatePath(`/${isLocale(locale) ? locale : defaultLocale}/app`, "layout");
const log = async (tenantId: string, act: string) => (await createClient()).rpc("log_action", { tid: tenantId, act, tgt: "paypal" });

export async function savePayPalKeys(_: PayPalFormState, fd: FormData): Promise<PayPalFormState> {
  const [m, user] = await Promise.all([owner(), getUser()]);
  if (!m) return { error: "ownerOnly" };
  if (!user?.email_confirmed_at) return { error: "verify" };
  const [clientId, secret] = [cleanKey(fd.get("client")), cleanKey(fd.get("secret"))];
  if (!clientId || !secret || clientId === secret) return { error: "format" };
  try {
    const r = await connectPayPal(m.tenant, clientId, secret);
    if (r !== "ok") return { error: r };
  } catch (e) {
    console.error("paypal connect failed", e instanceof Error ? e.message : "unknown"); // jamais les clés
    return { error: "failed" };
  }
  await log(m.tenant.id, "payments.paypal_on");
  refreshApp(fd.get("locale"));
  return { ok: true };
}

/** Montre ou cache le bouton. Les abonnés qui paient déjà par PayPal ne changent pas. */
export async function togglePayPal(_: PayPalFormState, fd: FormData): Promise<PayPalFormState> {
  const m = await owner();
  if (!m) return { error: "ownerOnly" };
  const { error } = await adminClient().from("paypal_accounts").update({ enabled: fd.get("on") === "1" } as never).eq("tenant_id", m.tenant.id).eq("live", paypalLive());
  if (error) return { error: "failed" };
  refreshApp(fd.get("locale"));
}

/** Oublie les clés. Refusé tant que des abonnés paient par PayPal : Klubo ne pourrait plus suivre ni arrêter leurs abonnements. */
export async function removePayPal(_: PayPalFormState, fd: FormData): Promise<PayPalFormState> {
  const m = await owner();
  if (!m) return { error: "ownerOnly" };
  const db = adminClient();
  const { count, error } = await db.from("paypal_subscriptions").select("id", { count: "exact", head: true }).eq("tenant_id", m.tenant.id).eq("live", paypalLive()).in("status", ["active", "late", "unpaid", "paused"]);
  if (error) return { error: "failed" };
  if (count) return { error: "running" };
  if ((await db.from("paypal_accounts").delete().eq("tenant_id", m.tenant.id).eq("live", paypalLive())).error) return { error: "failed" };
  await log(m.tenant.id, "payments.paypal_off");
  refreshApp(fd.get("locale"));
}
