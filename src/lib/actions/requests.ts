"use server";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { isLocale } from "@/i18n/routing";
import type { Exchange } from "@/lib/assistant";
import { BRAND_DEFAULT, HEX, logoUrl } from "@/lib/brand";
import { canEditSubscribers, getMembership, getUser } from "@/lib/dal";
import { brandEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

const refresh = (locale: string) => revalidatePath(`/${locale}/app`, "layout"); // la page et le compteur de l'onglet

export async function setRequestStatus(fd: FormData) {
  const id = uuidSchema.safeParse(fd.get("id"));
  const status = z.enum(["open", "done"]).safeParse(fd.get("status"));
  const locale = fd.get("locale");
  if (!id.success || !status.success || !isLocale(locale)) return;
  const m = await getMembership();
  if (!m || !canEditSubscribers(m.role)) return;
  const supabase = await createClient();
  const { data } = await supabase.from("support_requests").update({ status: status.data }).eq("id", id.data).eq("tenant_id", m.tenant.id).select("id");
  if (data?.length) await supabase.rpc("log_action", { tid: m.tenant.id, act: `request.${status.data}`, tgt: id.data });
  refresh(locale);
}

export type ReplyState = { ok?: boolean; error?: "empty" | "noAddress" | "notSent"; draft?: string } | undefined;

/** Répond à l'abonné par e-mail, à l'image du média, puis classe la demande. Si l'e-mail ne part pas, rien n'est gardé. */
export async function replyToRequest(_: ReplyState, fd: FormData): Promise<ReplyState> {
  // Un navigateur compte un retour à la ligne pour 1 caractère mais en envoie 2
  const draft = String(fd.get("body") ?? "").replace(/\r\n/g, "\n");
  const body = z.string().trim().min(1).max(4000).safeParse(draft);
  if (!body.success) return { error: "empty", draft: draft.slice(0, 4000) };
  const failed: ReplyState = { error: "notSent", draft };
  const id = uuidSchema.safeParse(fd.get("id"));
  const locale = fd.get("locale");
  const [m, user] = await Promise.all([getMembership(), getUser()]);
  if (!id.success || !isLocale(locale) || !m || !user || !canEditSubscribers(m.role) || !emailConfigured()) return failed;

  const supabase = await createClient();
  const [{ data: request }, { data: settings }, { data: brand }] = await Promise.all([
    supabase.from("support_requests").select("messages, locale, subscribers(email)").eq("id", id.data).eq("tenant_id", m.tenant.id).maybeSingle(),
    supabase.from("assistant_settings").select("support_email").eq("tenant_id", m.tenant.id).maybeSingle(),
    supabase.from("brand_settings").select("primary_color, logo_path").eq("tenant_id", m.tenant.id).maybeSingle(),
  ]);
  const reader = Array.isArray(request?.subscribers) ? request.subscribers[0] : request?.subscribers;
  if (!request || !reader) return failed;
  // Sans adresse où arrive la suite, un abonné qui répond écrirait dans le vide
  if (!settings?.support_email) return { error: "noAddress", draft };

  const db = adminClient();
  const { data: saved, error } = await db.from("support_replies").insert({ request_id: id.data, tenant_id: m.tenant.id, author: user.id, body: body.data } as never).select("id").single();
  if (error) {
    console.error("request reply", error.code);
    return failed;
  }
  try {
    const t = await getTranslations({ locale: isLocale(request.locale) ? request.locale : locale, namespace: "mail" });
    const name = m.tenant.name;
    const title = t("reply.title");
    const question = (request.messages as Exchange[]).at(-1)?.q;
    const after = [...(question ? [t("reply.recap", { question })] : []), t("reply.more")];
    const footer = t("footer", { brand: name });
    await sendEmail({
      to: reader.email,
      replyTo: settings.support_email,
      fromName: name,
      subject: t("reply.subject", { brand: name }),
      text: [title, "", body.data, "", ...after, "", footer].join("\n"),
      html: brandEmailHtml({
        brand: name,
        logo: logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, brand?.logo_path ?? null),
        color: brand?.primary_color && HEX.test(brand.primary_color) ? brand.primary_color : BRAND_DEFAULT.primary_color,
        title,
        paragraphs: [...body.data.split(/\n+/), ...after],
        footer,
      }),
    });
  } catch (e) {
    console.error("request reply email", e instanceof Error ? e.message : "unknown");
    await db.from("support_replies").delete().eq("id", (saved as { id: string }).id);
    return failed;
  }
  await supabase.from("support_requests").update({ status: "done" }).eq("id", id.data).eq("tenant_id", m.tenant.id);
  await supabase.rpc("log_action", { tid: m.tenant.id, act: "request.replied", tgt: id.data });
  refresh(locale);
  return { ok: true };
}
