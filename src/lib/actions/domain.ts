"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { getMembership, requireUser, canEditOffers } from "@/lib/dal";
import { isLocale, defaultLocale } from "@/i18n/routing";
import { env } from "@/lib/env";
import { addDomain, domainStatus, domainsConfigured, removeDomain } from "@/lib/vercel-domains";

export type DomainState = { ok?: boolean; error?: "forbidden" | "invalid" | "reserved" | "taken" | "one" | "unavailable" | "genericError" } | undefined;
const loc = (fd: FormData) => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};
const HOST = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

async function editor(fd: FormData) {
  await requireUser(loc(fd));
  const m = await getMembership();
  return m && canEditOffers(m.role) ? m : null;
}

// « https://Abo.LeMedia.fr/ » → « abo.lemedia.fr »
function normalize(raw: unknown) {
  return String(raw ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
}
function reserved(h: string) {
  const own = new URL(env().NEXT_PUBLIC_SITE_URL).hostname;
  return h === own || h.endsWith(".vercel.app") || h.endsWith(".supabase.co") || /(^|\.)klubo\./.test(h) || h === "localhost";
}

async function refresh(tenantId: string, hostname: string) {
  const s = await domainStatus(hostname);
  await adminClient()
    .from("custom_domains")
    .update({ verified: s.verified, dns_ok: s.dnsOk, records: s.records, checked_at: new Date().toISOString() } as never)
    .eq("tenant_id", tenantId);
}

export async function connectDomain(_: DomainState, fd: FormData): Promise<DomainState> {
  const m = await editor(fd);
  if (!m) return { error: "forbidden" };
  if (!domainsConfigured()) return { error: "unavailable" };
  const h = normalize(fd.get("hostname"));
  if (!HOST.test(h) || h.length > 253) return { error: "invalid" };
  if (reserved(h)) return { error: "reserved" };
  const db = adminClient();
  const { data: rows } = await db.from("custom_domains").select("tenant_id, hostname").or(`tenant_id.eq.${m.tenant.id},hostname.eq.${h}`);
  const list = (rows ?? []) as { tenant_id: string; hostname: string }[];
  if (list.some((r) => r.hostname === h && r.tenant_id !== m.tenant.id)) return { error: "taken" };
  if (list.some((r) => r.tenant_id === m.tenant.id && r.hostname !== h)) return { error: "one" };
  try {
    await addDomain(h);
    if (!list.length) {
      const { error } = await db.from("custom_domains").insert({ tenant_id: m.tenant.id, hostname: h } as never);
      if (error) return { error: error.code === "23505" ? "taken" : "genericError" };
    }
    await refresh(m.tenant.id, h);
  } catch (e) {
    console.error("domain connect failed", e instanceof Error ? e.message : "unknown");
    return { error: "genericError" };
  }
  const supabase = await createClient();
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "domain.add", tgt: h });
  revalidatePath(`/${loc(fd)}/app/brand`);
  return { ok: true };
}

export async function checkDomain(_: DomainState, fd: FormData): Promise<DomainState> {
  const m = await editor(fd);
  if (!m) return { error: "forbidden" };
  if (!domainsConfigured()) return { error: "unavailable" };
  const { data } = await adminClient().from("custom_domains").select("hostname").eq("tenant_id", m.tenant.id).maybeSingle();
  const h = (data as { hostname: string } | null)?.hostname;
  if (!h) return { error: "genericError" };
  try {
    await refresh(m.tenant.id, h);
  } catch (e) {
    console.error("domain check failed", e instanceof Error ? e.message : "unknown");
    return { error: "genericError" };
  }
  revalidatePath(`/${loc(fd)}/app/brand`);
  return { ok: true };
}

export async function disconnectDomain(_: DomainState, fd: FormData): Promise<DomainState> {
  const m = await editor(fd);
  if (!m) return { error: "forbidden" };
  const db = adminClient();
  const { data } = await db.from("custom_domains").select("hostname").eq("tenant_id", m.tenant.id).maybeSingle();
  const h = (data as { hostname: string } | null)?.hostname;
  if (h) {
    try {
      if (domainsConfigured()) await removeDomain(h);
    } catch (e) {
      console.error("domain remove failed", e instanceof Error ? e.message : "unknown");
      return { error: "genericError" };
    }
    await db.from("custom_domains").delete().eq("tenant_id", m.tenant.id);
    const supabase = await createClient();
    await supabase.rpc("log_action", { tid: m.tenant.id, act: "domain.remove", tgt: h });
  }
  revalidatePath(`/${loc(fd)}/app/brand`);
  return { ok: true };
}
