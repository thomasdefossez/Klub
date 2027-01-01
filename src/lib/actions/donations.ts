"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { canEditOffers, getMembership, requireUser } from "@/lib/dal";
import { donationSettings, parseDonation } from "@/lib/donation-rules";
import { subscribeUrl } from "@/lib/paywall-config";
import { stripeLive } from "@/lib/server-env";
import { stripe } from "@/lib/stripe";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const slugSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60);
const localeOf = (fd: FormData) => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};

export type DonationState = { ok?: boolean; error?: "purpose" | "amounts" | "failed" } | undefined;
export async function saveDonations(_: DonationState, fd: FormData): Promise<DonationState> {
  const locale = localeOf(fd);
  await requireUser(locale);
  const m = await getMembership();
  if (!m || !canEditOffers(m.role)) return { error: "failed" };
  const values = donationSettings({
    enabled: fd.get("enabled") === "on",
    purpose: String(fd.get("purpose") ?? "").trim().replace(/\s+/g, " "),
    amounts: [0, 1, 2].map((n) => fd.get(`amount_${n}`)),
  });
  if (typeof values === "string") return { error: values };
  const supabase = await createClient();
  const { error } = await supabase.from("donation_settings").upsert({ ...values, tenant_id: m.tenant.id, updated_at: new Date().toISOString() });
  if (error) {
    console.error("donation settings save failed", error.code);
    return { error: "failed" };
  }
  await supabase.rpc("log_action", { tid: m.tenant.id, act: values.enabled ? "donations.on" : "donations.off", tgt: null });
  revalidatePath(`/${locale}/app/brand`);
  return { ok: true };
}

export type GiveState = { error: "amount" | "unavailable" | "failed" } | undefined;
/** Un lecteur donne : paiement unique sur le compte Stripe du média. Le montant est le sien, entre les bornes de Klubo. */
export async function startDonation(_: GiveState, fd: FormData): Promise<GiveState> {
  const locale = localeOf(fd);
  const slug = slugSchema.safeParse(fd.get("slug"));
  if (!slug.success) return { error: "unavailable" };
  const other = String(fd.get("other") ?? "").trim();
  const cents = parseDonation(other || fd.get("amount"));
  if (cents === null) return { error: "amount" };
  const db = adminClient();
  let url: string | null = null;
  try {
    const { data: t } = await db.from("tenants").select("id, name, slug, suspended_at").eq("slug", slug.data).maybeSingle();
    const tenant = t as { id: string; name: string; slug: string; suspended_at: string | null } | null;
    if (!tenant || tenant.suspended_at) return { error: "unavailable" };
    const [{ data: acc }, { data: set }, base] = await Promise.all([
      db.from("stripe_accounts").select("account_id, charges_enabled").eq("tenant_id", tenant.id).eq("livemode", stripeLive()).maybeSingle(),
      db.from("donation_settings").select("enabled").eq("tenant_id", tenant.id).maybeSingle(),
      subscribeUrl({ tenantId: tenant.id, name: tenant.name, slug: tenant.slug }, locale),
    ]);
    const account = acc as { account_id: string; charges_enabled: boolean } | null;
    if (!account?.charges_enabled || !(set as { enabled: boolean } | null)?.enabled) return { error: "unavailable" };
    const label = (await getTranslations({ locale, namespace: "pub.give" }))("line", { brand: tenant.name });
    const metadata = { klubo_donation: "1", klubo_locale: locale };
    const session = await stripe().checkout.sessions.create(
      {
        mode: "payment",
        submit_type: "donate",
        // Carte (et Apple Pay, Google Pay) : la réponse est immédiate, le merci peut partir tout de suite
        allowed_payment_method_types: ["card"],
        // Aucun taux de TVA : rien n'est vendu en échange
        line_items: [{ quantity: 1, price_data: { currency: "eur", unit_amount: cents, product_data: { name: label } } }],
        success_url: `${base}?given=1`,
        cancel_url: `${base}#don`,
        locale,
        metadata,
        payment_intent_data: { description: label, metadata },
      },
      { stripeAccount: account.account_id },
    );
    url = session.url;
  } catch (e) {
    console.error("donation checkout failed", e instanceof Error ? e.message : "unknown");
    return { error: "failed" };
  }
  if (!url) return { error: "failed" };
  redirect(url);
}
