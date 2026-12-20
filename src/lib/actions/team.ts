"use server";
import { createHash, randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canManageTeam, getMembership, getUser } from "@/lib/dal";
import { env } from "@/lib/env";
import { isLocale, defaultLocale } from "@/i18n/routing";
import { emailSchema, roleSchema, uuidSchema } from "@/lib/validation";

export type InviteState = { error?: "fixFields" | "genericError"; link?: string; email?: string } | undefined;

// Invitation : jeton aléatoire de 32 octets, seul son hachage est stocké, usage unique, expire en 7 jours (AUTH-09).
export async function invite(_: InviteState, fd: FormData): Promise<InviteState> {
  const locale = isLocale(fd.get("locale")) ? (fd.get("locale") as string) : defaultLocale;
  const email = emailSchema.safeParse(fd.get("email"));
  const role = roleSchema.safeParse(fd.get("role"));
  if (!email.success || !role.success) return { error: "fixFields" };
  const [m, user] = await Promise.all([getMembership(), getUser()]);
  if (!m || !user || !canManageTeam(m.role)) return { error: "genericError" };
  const token = randomBytes(32).toString("base64url");
  const supabase = await createClient();
  await supabase.from("invitations").delete().eq("tenant_id", m.tenant.id).eq("email", email.data).is("accepted_at", null);
  const { error } = await supabase.from("invitations").insert({
    tenant_id: m.tenant.id, email: email.data, role: role.data, invited_by: user.id,
    token_hash: createHash("sha256").update(token).digest("hex"),
  });
  if (error) return { error: "genericError" };
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "member.invite", tgt: `${email.data}:${role.data}` });
  revalidatePath(`/${locale}/app/account`);
  return { link: `${env().NEXT_PUBLIC_SITE_URL}/${locale}/join?token=${token}`, email: email.data };
}

export async function removeMember(fd: FormData) {
  const uid = uuidSchema.safeParse(fd.get("user"));
  const locale = fd.get("locale");
  if (!uid.success || !isLocale(locale)) return;
  const m = await getMembership();
  if (!m || !canManageTeam(m.role)) return;
  const supabase = await createClient();
  const { data } = await supabase.from("memberships").delete().eq("tenant_id", m.tenant.id).eq("user_id", uid.data).neq("role", "owner").select("user_id");
  if (data?.length) await supabase.rpc("log_action", { tid: m.tenant.id, act: "member.remove", tgt: uid.data });
  revalidatePath(`/${locale}/app/account`);
}

export async function revokeInvite(fd: FormData) {
  const id = uuidSchema.safeParse(fd.get("id"));
  const locale = fd.get("locale");
  if (!id.success || !isLocale(locale)) return;
  const m = await getMembership();
  if (!m || !canManageTeam(m.role)) return;
  const supabase = await createClient();
  await supabase.from("invitations").delete().eq("id", id.data).eq("tenant_id", m.tenant.id);
  revalidatePath(`/${locale}/app/account`);
}

export async function acceptInvite(fd: FormData) {
  const locale = isLocale(fd.get("locale")) ? (fd.get("locale") as string) : defaultLocale;
  const token = fd.get("token");
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{30,100}$/.test(token)) redirect(`/${locale}/join?error=1`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("accept_invitation", { p_token: token });
  if (error) redirect(`/${locale}/join?error=1`);
  redirect(`/${locale}/app`);
}
