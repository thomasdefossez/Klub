"use server";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { defaultLocale, intlLocale, isLocale } from "@/i18n/routing";
import { hasOption } from "@/lib/options";
import { prepaid } from "@/lib/prepaid";
import { currentReader, loadAccount, readerUrls, siteBySlug } from "@/lib/reader-account";
import { ensurePrice, ensureTaxRate, stripe } from "@/lib/stripe";
import { adminClient } from "@/lib/supabase/admin";
import { addressCountries } from "@/lib/validation";
import type { VatBps } from "@/lib/vat-rules";

/**
 * Un abonné repris d'un autre outil enregistre sa carte : l'abonnement commence tout de suite chez Stripe, mais rien n'est prélevé
 * avant la fin de ce qu'il a déjà payé. Prix et date sont relus ici, jamais pris dans le formulaire.
 */
export async function continueSubscription(fd: FormData) {
  const l = fd.get("locale");
  const locale = isLocale(l) ? l : defaultLocale;
  const site = await siteBySlug(fd.get("slug"));
  if (!site) return;
  const [reader, urls] = await Promise.all([currentReader(site.tenantId), readerUrls(site, locale)]);
  if (!reader) redirect(urls.account); // session expirée
  let to = `${urls.account}?n=error`;
  try {
    const [p, { subs }] = await Promise.all([prepaid(site, reader), loadAccount(site, reader)]);
    const offer = p?.offers.find((o) => o.id === fd.get("offer"));
    if (!p || !offer || subs.some((s) => s.state !== "ended")) to = urls.account; // déjà fait, ou offre retirée
    else {
      const { data, error } = await adminClient().from("tenants").select("vat_bps").eq("id", site.tenantId).single();
      if (error) throw new Error(error.message);
      const vat = (data as { vat_bps: VatBps | null }).vat_bps;
      const [price, tax, paper, t] = await Promise.all([
        ensurePrice(offer, p.account),
        vat === null ? null : ensureTaxRate(site.tenantId, p.account, vat),
        offer.print ? hasOption(site.tenantId, "print") : false,
        getTranslations({ locale }),
      ]);
      const date = new Intl.DateTimeFormat(intlLocale[locale], { dateStyle: "long", timeZone: "Europe/Paris" }).format(p.firstPayment);
      const session = await stripe().checkout.sessions.create(
        {
          mode: "subscription",
          line_items: [{ price, quantity: 1 }],
          customer_email: reader.email, // le webhook retrouve l'abonné par cet e-mail
          payment_method_collection: "always",
          success_url: `${urls.absolute}?n=continued`,
          cancel_url: urls.absolute,
          locale,
          billing_address_collection: "required",
          ...(paper && { shipping_address_collection: { allowed_countries: [...addressCountries] } }),
          custom_text: { submit: { message: t("reader.prepaid.stripe", { date }) } }, // Stripe parle d'un « essai gratuit »
          metadata: { klubo_offer_id: offer.id },
          subscription_data: {
            trial_end: Math.floor(p.firstPayment.getTime() / 1000),
            ...(tax && { default_tax_rates: [tax] }),
            metadata: { klubo_offer_id: offer.id, klubo_tenant_id: site.tenantId, klubo_locale: locale },
          },
        },
        { stripeAccount: p.account },
      );
      if (session.url) to = session.url;
    }
  } catch (e) {
    console.error("prepaid: session failed", e instanceof Error ? e.name : "unknown");
  }
  redirect(to);
}
