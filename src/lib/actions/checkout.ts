"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { isLocale, defaultLocale } from "@/i18n/routing";
import { adminClient } from "@/lib/supabase/admin";
import { ensureIntroCoupon, ensurePrice, ensureTaxRate, stripe } from "@/lib/stripe";
import { env } from "@/lib/env";
import { hasOption } from "@/lib/options";
import { isPeriod, type Offer } from "@/lib/offers";
import { addressCountries } from "@/lib/validation";
import { journeyMetadata } from "@/lib/activity";
import { sellerOf } from "@/lib/mollie";
import { stripeLive } from "@/lib/server-env";
import type { VatBps } from "@/lib/vat-rules";

export type CheckoutState = { error?: "unavailable" | "genericError" } | undefined;
const input = z.object({ slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60), offer: z.uuid() });

/**
 * Un visiteur choisit une offre : on crée une session Stripe Checkout sur le compte du client.
 * Le prix est TOUJOURS relu en base (jamais pris dans le formulaire, PAY-03) ; Stripe gère la carte et 3-D Secure.
 */
export async function startCheckout(_: CheckoutState, fd: FormData): Promise<CheckoutState> {
  const l = fd.get("locale");
  const locale = isLocale(l) ? l : defaultLocale;
  const parsed = input.safeParse({ slug: fd.get("slug"), offer: fd.get("offer") });
  if (!parsed.success) return { error: "unavailable" };
  const db = adminClient();
  let url: string | null = null;
  try {
    const { data: t } = await db.from("tenants").select("id, name, slug, locale, suspended_at, vat_bps").eq("slug", parsed.data.slug).maybeSingle();
    const tenant = t as { id: string; name: string; slug: string; locale: string; suspended_at: string | null; vat_bps: VatBps | null } | null;
    if (!tenant || tenant.suspended_at) return { error: "unavailable" };
    if ((await sellerOf(tenant.id)).provider !== "stripe") return { error: "unavailable" }; // page ouverte avant le changement de prestataire
    const [{ data: acc }, { data: off }, { data: dom }] = await Promise.all([
      db.from("stripe_accounts").select("account_id, charges_enabled").eq("tenant_id", tenant.id).eq("livemode", stripeLive()).maybeSingle(),
      db.from("offers").select("id, kind, price_cents, intro_price_cents, intro_periods, link_only, active, print, stripe_price_id, stripe_price_cents").eq("tenant_id", tenant.id).eq("id", parsed.data.offer).maybeSingle(),
      db.from("custom_domains").select("hostname").eq("tenant_id", tenant.id).eq("verified", true).eq("dns_ok", true).maybeSingle(),
    ]);
    const account = acc as { account_id: string; charges_enabled: boolean } | null;
    const offer = off as Offer & { stripe_price_id: string | null; stripe_price_cents: number | null } | null;
    if (!account?.charges_enabled || !offer?.active || !isPeriod(offer.kind) || offer.price_cents <= 0) return { error: "unavailable" };
    const paper = offer.print && (await hasOption(tenant.id, "print"));
    const price = await ensurePrice(offer, account.account_id);
    const intro = await ensureIntroCoupon(offer, account.account_id, tenant.locale);
    const tax = tenant.vat_bps === null ? null : await ensureTaxRate(tenant.id, account.account_id, tenant.vat_bps);
    // Retour sur le domaine du client s'il est actif, sinon sur l'adresse Klubo
    const host = (dom as { hostname: string } | null)?.hostname;
    const base = host ? `https://${host}/${locale}` : `${env().NEXT_PUBLIC_SITE_URL}/${locale}/s/${tenant.slug}`;
    const session = await stripe().checkout.sessions.create(
      {
        mode: "subscription",
        line_items: [{ price, quantity: 1 }],
        ...(intro && { discounts: [{ coupon: intro }] }),
        success_url: `${base}?ok=1`,
        cancel_url: offer.link_only ? `${base}?offer=${offer.id}` : base,
        locale: locale,
        // Nom et adresse de l'acheteur, exigés sur une facture : Stripe les garde sur sa fiche client
        billing_address_collection: "required",
        // Papier compris : Stripe demande le nom et l'adresse de livraison, repris au retour du webhook
        ...(paper && { shipping_address_collection: { allowed_countries: [...addressCountries] } }),
        metadata: { klubo_offer_id: offer.id, ...journeyMetadata(fd) },
        subscription_data: { ...(tax && { default_tax_rates: [tax] }), metadata: { klubo_offer_id: offer.id, klubo_tenant_id: tenant.id, klubo_locale: locale } },
      },
      { stripeAccount: account.account_id },
    );
    url = session.url;
  } catch {
    return { error: "genericError" };
  }
  if (!url) return { error: "genericError" };
  redirect(url);
}
