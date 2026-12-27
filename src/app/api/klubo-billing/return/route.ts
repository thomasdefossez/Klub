import { NextResponse, type NextRequest } from "next/server";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { getMembership, getUser } from "@/lib/dal";
import { billingOpen, saveMethod } from "@/lib/klubo-billing";
import { env } from "@/lib/env";

// Retour de Stripe après l'enregistrement d'une carte ou d'un IBAN. Propriétaire uniquement ; l'état est relu chez Stripe.
export async function GET(request: NextRequest) {
  const l = request.nextUrl.searchParams.get("l");
  const locale = isLocale(l) ? l : defaultLocale;
  const base = `${env().NEXT_PUBLIC_SITE_URL}/${locale}`;
  if (!(await getUser())) return NextResponse.redirect(`${base}/login`, 303);
  const m = await getMembership();
  const session = request.nextUrl.searchParams.get("session") ?? "";
  let ok = false;
  if (m?.role === "owner" && billingOpen() && /^cs_[A-Za-z0-9_]+$/.test(session)) {
    ok = await saveMethod(m.tenant.id, session).catch((e) => {
      console.error("klubo billing: method not saved", e instanceof Error ? e.name : "unknown");
      return false;
    });
  }
  return NextResponse.redirect(`${base}/app/account?n=${ok ? "method" : "methodError"}`, 303);
}
