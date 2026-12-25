import { NextResponse, type NextRequest } from "next/server";
import { isLocale, defaultLocale } from "@/i18n/routing";
import { getMembership, getUser } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { onboardingLink } from "@/lib/stripe";
import { env } from "@/lib/env";
import { stripeLive } from "@/lib/server-env";

// Stripe renvoie ici quand un lien d'onboarding a expiré : on en génère un neuf (propriétaire uniquement).
export async function GET(request: NextRequest) {
  const l = request.nextUrl.searchParams.get("l");
  const locale = isLocale(l) ? l : defaultLocale;
  const base = env().NEXT_PUBLIC_SITE_URL;
  if (!(await getUser())) return NextResponse.redirect(`${base}/${locale}/login`, 303);
  const m = await getMembership();
  if (!m || m.role !== "owner") return NextResponse.redirect(`${base}/${locale}/onboarding`, 303);
  const supabase = await createClient();
  const { data } = await supabase.from("stripe_accounts").select("account_id").eq("tenant_id", m.tenant.id).eq("livemode", stripeLive()).maybeSingle();
  if (!data) return NextResponse.redirect(`${base}/${locale}/onboarding`, 303);
  const link = await onboardingLink(data.account_id, locale);
  return NextResponse.redirect(link.url, 303);
}
