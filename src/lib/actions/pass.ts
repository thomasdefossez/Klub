"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { defaultLocale, isLocale, type Locale } from "@/i18n/routing";
import type { LoginState } from "@/lib/actions/reader";
import { BRAND_DEFAULT } from "@/lib/brand";
import { getMembership } from "@/lib/dal";
import { codeEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { closePassSession, newPassCode, openPass, openPassSession, passSession, sharePassEmail, spendPassCode } from "@/lib/pass";
import { normEmail } from "@/lib/paywall";
import { createClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation";

const localeOf = (fd: FormData): Locale => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};

// ----- Le média : son accord, son départ. Le propriétaire seulement, vérifié ici et en base. -----

const PROBLEMS = ["changed", "vat", "site", "left"] as const;
export type PassAnswerState = { error: (typeof PROBLEMS)[number] | "failed"; site?: string } | undefined;
const answerSchema = z.object({ pass: uuidSchema, version: z.coerce.number().int().positive() });

export async function answerPass(_: PassAnswerState, fd: FormData): Promise<PassAnswerState> {
  const locale = localeOf(fd);
  const m = await getMembership();
  const p = answerSchema.safeParse({ pass: fd.get("pass"), version: fd.get("version") });
  const accept = fd.get("answer") === "yes";
  const raw = String(fd.get("site") ?? "").trim().slice(0, 300);
  if (m?.role !== "owner" || !p.success) return { error: "failed", site: raw };
  let site: string | null = null;
  if (accept) {
    // « lemedia.fr » suffit : l'adresse est toujours en https, sans la partie après #
    const url = URL.parse(/^https?:\/\//i.test(raw) ? raw.replace(/^http:/i, "https:") : `https://${raw}`);
    if (!url || !url.hostname.includes(".") || url.username || url.password) return { error: "site", site: raw };
    url.hash = "";
    site = url.href;
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("pass_answer", { p_tenant: m.tenant.id, p_pass: p.data.pass, p_version: p.data.version, p_accept: accept, p_site_url: site });
  revalidatePath(`/${locale}/app/pass`);
  if (error) {
    const known = PROBLEMS.find((k) => k === error.message);
    if (!known) console.error("pass_answer", error.code);
    return { error: known ?? "failed", site: raw };
  }
}

export async function leavePass(_: PassAnswerState, fd: FormData): Promise<PassAnswerState> {
  const m = await getMembership();
  const id = uuidSchema.safeParse(fd.get("pass"));
  if (m?.role !== "owner" || !id.success) return { error: "failed" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("pass_leave", { p_tenant: m.tenant.id, p_pass: id.data });
  if (error) return { error: "failed" };
  revalidatePath(`/${localeOf(fd)}/app/pass`);
}

// ----- Le lecteur d'essai, sur la page du pass -----

/** Connexion par code. La réponse est la même que l'adresse soit connue ou non ; l'e-mail part après elle. */
export async function passLogin(_: LoginState, fd: FormData): Promise<LoginState> {
  const locale = localeOf(fd);
  const pass = await openPass(fd.get("slug"));
  if (!pass || !emailConfigured()) return { step: "email", error: "unavailable" };
  const email = normEmail(fd.get("email"));
  if (fd.get("step") === "restart") return { step: "email", email: email ?? undefined };
  if (!email) return { step: "email", error: "invalidEmail" };
  if (fd.get("step") !== "code") {
    const r = await newPassCode(pass.id, email);
    if (r === "busy") return { step: "email", email, error: "tooMany" };
    const code = r.code;
    if (code) after(() => mailCode(pass.name, email, locale, code));
    return { step: "code", email };
  }
  const code = String(fd.get("code") ?? "").replace(/\s/g, "");
  const reader = /^\d{6}$/.test(code) ? await spendPassCode(pass.id, email, code) : null;
  if (!reader) return { step: "code", email, error: "badCode" };
  await openPassSession(pass.id, reader);
  redirect(`/${locale}/pass/${pass.id}`);
}

async function mailCode(brand: string, email: string, locale: Locale, code: string) {
  try {
    const t = await getTranslations({ locale, namespace: "pw" });
    const intro = t("mailIntro", { brand });
    const outro = t("mailOutro");
    await sendEmail({ to: email, fromName: brand, subject: t("mailSubject", { code, brand }), text: `${intro}\n\n${code}\n\n${outro}`, html: codeEmailHtml(brand, intro, code, outro, BRAND_DEFAULT.primary_color) });
  } catch (e) {
    console.error("pass code email failed", e instanceof Error ? e.message : "unknown");
  }
}

export async function passLogout(fd: FormData) {
  const pass = await openPass(fd.get("pass"));
  if (!pass) return;
  await closePassSession(pass.id);
  redirect(`/${localeOf(fd)}/pass/${pass.id}`);
}

/** Donner son e-mail à un média, ou le reprendre */
export async function sharePass(fd: FormData) {
  const pass = await openPass(fd.get("pass"));
  const tenant = uuidSchema.safeParse(fd.get("media"));
  const reader = pass && (await passSession(pass.id));
  if (!pass || !tenant.success) return;
  if (reader) await sharePassEmail(pass.id, reader, tenant.data, fd.get("on") === "1");
  revalidatePath(`/${localeOf(fd)}/pass/${pass.id}`);
}
