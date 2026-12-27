"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireEditor } from "@/lib/editor";
import { brandEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { emailSchema, uuidSchema } from "@/lib/validation";

const loc = (fd: FormData) => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};

export type InviteClientState = { error?: string; sent?: boolean; link?: string; email?: string } | undefined;
const inviteSchema = z.object({ name: z.string().trim().min(2).max(60), email: emailSchema });

export async function inviteClient(_: InviteClientState, fd: FormData): Promise<InviteClientState> {
  const locale = loc(fd);
  await requireEditor(locale);
  const p = inviteSchema.safeParse({ name: fd.get("name"), email: fd.get("email") });
  if (!p.success) return { error: "Vérifie le nom du média et l'adresse e-mail." };
  const { name, email } = p.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_invite", { p_name: name, p_email: email });
  if (error) return { error: "L'invitation n'a pas été enregistrée. Réessaie." };
  revalidatePath(`/${locale}/admin`);
  const link = `${env().NEXT_PUBLIC_SITE_URL}/fr/signup`;
  if (!emailConfigured()) return { link, email };
  const paragraphs = [
    `Votre espace Klubo est prêt à être créé pour ${name}. Vous y réglez vous-même vos paiements, vos offres et votre page d'abonnement.`,
    `Créez votre compte avec cette adresse e-mail : ${email}.`,
  ];
  try {
    await sendEmail({
      to: email,
      fromName: "Klubo",
      subject: "Votre invitation à rejoindre Klubo",
      text: `${paragraphs.join("\n\n")}\n\n${link}`,
      html: brandEmailHtml({ brand: "Klubo", logo: null, color: "#1B1238", title: "Bienvenue sur Klubo", paragraphs, cta: { label: "Créer mon compte", url: link }, footer: "Vous recevez cet e-mail car Klubo vous a invité à créer un compte." }),
    });
    return { sent: true, email };
  } catch (e) {
    console.error("client invite email failed", e instanceof Error ? e.message : "unknown");
    return { link, email };
  }
}

export async function removeInvite(fd: FormData) {
  const locale = loc(fd);
  await requireEditor(locale);
  const id = uuidSchema.safeParse(fd.get("id"));
  if (!id.success) throw new Error("invalid invite id");
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_remove_invite", { p_id: id.data });
  if (error) throw new Error(`admin_remove_invite: ${error.code}`);
  revalidatePath(`/${locale}/admin`);
}

export async function setSuspended(fd: FormData) {
  const locale = loc(fd);
  await requireEditor(locale);
  const id = uuidSchema.safeParse(fd.get("id"));
  const on = z.enum(["1", "0"]).safeParse(fd.get("suspended"));
  if (!id.success || !on.success) throw new Error("invalid suspend request");
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_suspended", { p_tenant: id.data, p_suspended: on.data === "1" });
  if (error) throw new Error(`admin_set_suspended: ${error.code}`);
  revalidatePath(`/${locale}/admin`, "layout");
  redirect(`/${locale}/admin/clients/${id.data}`);
}

export type PricingState = { error?: string; ok?: boolean } | undefined;
const rate = z.string().trim().regex(/^\d{1,2}([.,]\d{1,3})?$/).transform((v) => Number(v.replace(",", ".")));
const pricingSchema = z.object({ free: z.string().trim().regex(/^\d{1,5}$/).transform(Number).pipe(z.number().max(10000)), r10k: rate, r50k: rate, above: rate });

export async function savePricing(_: PricingState, fd: FormData): Promise<PricingState> {
  const locale = loc(fd);
  await requireEditor(locale);
  const p = pricingSchema.safeParse(Object.fromEntries(["free", "r10k", "r50k", "above"].map((k) => [k, fd.get(k)])));
  if (!p.success) return { error: "Vérifie les montants : seuil gratuit de 10 000 au plus, prix avec 3 décimales au plus." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_save_pricing", { p_free: p.data.free, p_rate_10k: p.data.r10k, p_rate_50k: p.data.r50k, p_rate_above: p.data.above });
  if (error) return { error: "La grille n'a pas été enregistrée. Réessaie." };
  revalidatePath(`/${locale}/admin/pricing`);
  return { ok: true };
}

export type OptionFormState = { error?: string } | undefined;
const optionKey = z.enum(["institutions", "segments", "assistant", "tickets", "print", "delivery", "onboarding"]);
const priceCents = z.string().trim().regex(/^\d{1,5}([.,]\d{1,2})?$/).transform((v) => Math.round(Number(v.replace(",", ".")) * 100)).pipe(z.number().min(100).max(1000000));

export async function saveOption(_: OptionFormState, fd: FormData): Promise<OptionFormState> {
  const locale = loc(fd);
  await requireEditor(locale);
  const key = optionKey.safeParse(fd.get("key"));
  const mode = z.enum(["incl", "paid", "off"]).safeParse(fd.get("mode"));
  if (!key.success || !mode.success) return { error: "L'option n'a pas été reconnue. Recharge la page." };
  const price = mode.data === "paid" ? priceCents.safeParse(fd.get("price")) : null;
  if (price && !price.success) return { error: "Le prix doit être compris entre 1 € et 10 000 €, avec 2 décimales au plus." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_save_option", { p_option: key.data, p_mode: mode.data, p_price: price?.data ?? null });
  if (error) return { error: "L'option n'a pas été enregistrée. Réessaie." };
  revalidatePath(`/${locale}/admin`, "layout");
}

export async function setClientOption(_: OptionFormState, fd: FormData): Promise<OptionFormState> {
  const locale = loc(fd);
  await requireEditor(locale);
  const id = uuidSchema.safeParse(fd.get("client"));
  const key = optionKey.safeParse(fd.get("key"));
  const state = z.enum(["no", "on", "gift", "stop"]).safeParse(fd.get("state"));
  if (!id.success || !key.success || !state.success) return { error: "La demande n'a pas été reconnue. Recharge la page." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_option", { p_tenant: id.data, p_option: key.data, p_state: state.data });
  if (error?.message === "needs print") return { error: "Le portage s'ajoute aux envois papier : active d'abord « Envois papier » pour ce client." };
  if (error) return { error: "Le changement n'a pas été enregistré. Recharge la page et réessaie." };
  revalidatePath(`/${locale}/admin`, "layout");
}
