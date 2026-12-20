"use server";
import { redirect } from "next/navigation";
import { isLocale, defaultLocale } from "@/i18n/routing";
import { getMembership, requireUser } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { createConnectedAccount, onboardingLink } from "@/lib/stripe";
import { stripeConfigured } from "@/lib/server-env";

export type StripeState = { error?: "ownerOnly" | "verify" | "notReady" | "genericError" } | undefined;

/** Étape 3 de l'onboarding : connecter (ou reprendre la connexion) du compte Stripe du client. Propriétaire uniquement. */
export async function connectStripe(_: StripeState, fd: FormData): Promise<StripeState> {
  const l = fd.get("locale");
  const locale = isLocale(l) ? l : defaultLocale;
  const user = await requireUser(locale);
  const m = await getMembership();
  if (!m || m.role !== "owner") return { error: "ownerOnly" };
  if (!user.email_confirmed_at || !user.email) return { error: "verify" }; // AUTH-12
  if (!stripeConfigured()) return { error: "notReady" };

  let url: string;
  try {
    const supabase = await createClient();
    const { data } = await supabase.from("stripe_accounts").select("account_id").eq("tenant_id", m.tenant.id).maybeSingle();
    let accountId = data?.account_id as string | undefined;
    if (!accountId) {
      const account = await createConnectedAccount({ email: user.email, tenantId: m.tenant.id });
      accountId = account.id;
      const { error } = await adminClient()
        .from("stripe_accounts")
        .upsert({ tenant_id: m.tenant.id, account_id: account.id } as never, { onConflict: "tenant_id", ignoreDuplicates: true });
      if (error) return { error: "genericError" };
      await supabase.rpc("log_action", { tid: m.tenant.id, act: "stripe.connect", tgt: account.id });
    }
    url = (await onboardingLink(accountId, locale)).url;
  } catch {
    return { error: "genericError" };
  }
  redirect(url);
}
