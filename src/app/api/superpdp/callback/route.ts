import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { getMembership, getUser } from "@/lib/dal";
import { env } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { connect, superpdpOpen, type ConnectResult } from "@/lib/superpdp";
import { SUPERPDP_COOKIE } from "@/lib/superpdp-cookie";

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Retour de Super PDP après l'accord du propriétaire. Le témoin posé au départ prouve que c'est bien lui, dans ce navigateur, pour ce média.
export async function GET(request: NextRequest) {
  const jar = await cookies();
  const [state = "", verifier = "", tenant = "", l] = (jar.get(SUPERPDP_COOKIE)?.value ?? "").split(".");
  jar.delete({ name: SUPERPDP_COOKIE, path: "/api/superpdp" });
  const locale = isLocale(l) ? l : defaultLocale;
  const base = `${env().NEXT_PUBLIC_SITE_URL}/${locale}`;
  if (!(await getUser())) return NextResponse.redirect(`${base}/login`, 303);
  const m = await getMembership();
  const q = request.nextUrl.searchParams;
  const code = q.get("code") ?? "";
  let result: ConnectResult | "error" | "cancelled" = q.get("error") === "access_denied" ? "cancelled" : "error";
  if (code && state && same(q.get("state") ?? "", state) && m?.role === "owner" && m.tenant.id === tenant && (await superpdpOpen())) {
    try {
      const supabase = await createClient();
      const { data } = await supabase.from("tenants").select("siren").eq("id", tenant).maybeSingle();
      result = await connect(tenant, code, verifier, (data?.siren as string | null) ?? null);
      if (result === "ok") await supabase.rpc("log_action", { tid: tenant, act: "superpdp.connect", tgt: null });
    } catch (e) {
      console.error("superpdp: connection failed", e instanceof Error ? e.message : "unknown");
    }
  }
  return NextResponse.redirect(`${base}/app/account?pdp=${result}#einvoicing`, 303);
}
