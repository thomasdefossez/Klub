import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { getMembership, getUser } from "@/lib/dal";
import { env } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { connectMollie, mollieOpen, type MollieConnectResult } from "@/lib/mollie";
import { MOLLIE_COOKIE } from "@/lib/mollie-cookie";

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

// Retour de Mollie après l'accord du propriétaire. Le témoin posé au départ prouve que c'est bien lui, dans ce navigateur, pour ce média.
export async function GET(request: NextRequest) {
  const jar = await cookies();
  const [state = "", tenant = "", l, from] = (jar.get(MOLLIE_COOKIE)?.value ?? "").split(".");
  jar.delete({ name: MOLLIE_COOKIE, path: "/api/mollie" });
  const locale = isLocale(l) ? l : defaultLocale;
  const base = `${env().NEXT_PUBLIC_SITE_URL}/${locale}`;
  if (!(await getUser())) return NextResponse.redirect(`${base}/login`, 303);
  const m = await getMembership();
  const q = request.nextUrl.searchParams;
  const code = q.get("code") ?? "";
  let result: MollieConnectResult | "error" | "cancelled" = q.get("error") === "access_denied" ? "cancelled" : "error";
  if (code && state && same(q.get("state") ?? "", state) && m?.role === "owner" && m.tenant.id === tenant && (await mollieOpen())) {
    try {
      result = await connectMollie(tenant, code);
      if (result === "ok") await (await createClient()).rpc("log_action", { tid: tenant, act: "mollie.connect", tgt: null });
    } catch (e) {
      console.error("mollie: connection failed", e instanceof Error ? e.message : "unknown");
    }
  }
  return NextResponse.redirect(from === "onboarding" ? `${base}/onboarding?mollie=${result}` : `${base}/app/account?mollie=${result}#payments`, 303);
}
