"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isLocale } from "@/i18n/routing";
import { canManageTeam, getMembership } from "@/lib/dal";
import { issuer, newToken } from "@/lib/mcp";
import { backTo, PENDING_COOKIE, readPending, scopeOf, sha256 } from "@/lib/mcp-rules";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

export type McpState = { error: true } | undefined;

/** Réponse à la demande d'un assistant : retour chez lui avec un code, ou avec un refus. */
export async function answerAssistant(_: McpState, fd: FormData): Promise<McpState> {
  const jar = await cookies();
  const asked = readPending(jar.get(PENDING_COOKIE)?.value);
  if (!asked) return { error: true };
  let result: { code: string } | { error: string } = { error: "access_denied" };
  if (fd.get("answer") === "yes") {
    const m = await getMembership();
    // Le média affiché sur la page est celui qui est relié, même si l'équipe de la personne a changé entre-temps
    if (!m || fd.get("tenant") !== m.tenant.id) return { error: true };
    const code = newToken();
    const people = fd.get("people") === "on";
    const supabase = await createClient();
    const { error } = await supabase.rpc("mcp_approve", { p_tenant: m.tenant.id, p_client: asked.client, p_people: people, p_code: sha256(code), p_challenge: asked.challenge });
    if (error) {
      console.error("mcp: approval", error.code);
      return { error: true };
    }
    await supabase.rpc("log_action", { tid: m.tenant.id, act: "mcp.connect", tgt: `${asked.client}: ${scopeOf(people)}` });
    result = { code };
  }
  jar.delete(PENDING_COOKIE);
  redirect(backTo(asked.client, issuer(), asked.state, result));
}

/** Allume ou coupe l'accès pour tout le média. Rôle vérifié ici ET par la RLS ; couper efface les connexions (mcp_cut). */
export async function switchMcp(_: McpState, fd: FormData): Promise<McpState> {
  const locale = fd.get("locale");
  const m = await getMembership();
  if (!isLocale(locale) || !m || !canManageTeam(m.role)) return { error: true };
  const on = fd.get("on") === "1";
  const supabase = await createClient();
  const { data, error } = await supabase.from("tenants").update({ mcp_enabled: on }).eq("id", m.tenant.id).select("id");
  if (error || !data.length) return { error: true };
  await supabase.rpc("log_action", { tid: m.tenant.id, act: on ? "mcp.on" : "mcp.off", tgt: null });
  revalidatePath(`/${locale}/app/account`);
}

/** Retire un assistant. La RLS ne laisse voir et retirer que les siens, ou tous au propriétaire et aux admins. */
export async function removeAssistant(_: McpState, fd: FormData): Promise<McpState> {
  const locale = fd.get("locale");
  const id = uuidSchema.safeParse(fd.get("id"));
  const m = await getMembership();
  if (!isLocale(locale) || !id.success || !m) return { error: true };
  const supabase = await createClient();
  const { data, error } = await supabase.from("mcp_connections").delete().eq("id", id.data).eq("tenant_id", m.tenant.id).select("client");
  if (error) return { error: true };
  if (data.length) await supabase.rpc("log_action", { tid: m.tenant.id, act: "mcp.revoke", tgt: data[0].client });
  revalidatePath(`/${locale}/app/account`);
}
