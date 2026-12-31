"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { requireEditor } from "@/lib/editor";
import { createClient } from "@/lib/supabase/server";
import { emailSchema, parsePriceCents, uuidSchema } from "@/lib/validation";

// Pass communs, préparés par l'éditeur. La base revérifie son droit dans chaque fonction admin_pass*.

const loc = (fd: FormData) => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};
export type EditorPassState = { error?: string; ok?: boolean } | undefined;

const percent = (raw: unknown, max: number) => {
  const v = typeof raw === "string" && /^\d{1,3}([.,]\d)?$/.test(raw.trim()) ? Number(raw.trim().replace(",", ".")) : NaN;
  return v >= 0 && v <= max ? v : null;
};

export async function savePass(_: EditorPassState, fd: FormData): Promise<EditorPassState> {
  const locale = loc(fd);
  await requireEditor(locale);
  const id = fd.get("id") ? uuidSchema.safeParse(fd.get("id")) : null;
  const name = String(fd.get("name") ?? "").trim();
  const price = parsePriceCents(fd.get("price"));
  const commission = percent(fd.get("commission"), 50);
  const equal = percent(fd.get("equal"), 100);
  if (id && !id.success) return { error: "Ce pass n'existe plus. Recharge la page." };
  if (name.length < 2 || name.length > 60) return { error: "Donne un nom au pass, entre 2 et 60 caractères." };
  if (!price || price < 100 || price > 100_000) return { error: "Vérifie le prix : entre 1 € et 1 000 €." };
  if (commission === null) return { error: "Vérifie ta commission : entre 0 et 50 %." };
  if (equal === null || !Number.isInteger(equal)) return { error: "Vérifie la part à égalité : un nombre entier entre 0 et 100 %." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_pass_save", { p_id: id?.data ?? null, p_name: name, p_price: price, p_commission: Math.round(commission * 100), p_equal: equal });
  if (error) return { error: "Le pass n'a pas été enregistré. Réessaie." };
  revalidatePath(`/${locale}/admin/pass`, "layout");
  if (!id) redirect(`/${locale}/admin/pass/${data}`);
  return { ok: true };
}

/** Une action simple sur un pass : la fonction en base, ses arguments, puis la page est relue. */
async function act(fd: FormData, fn: string, args: (id: string) => Record<string, unknown> | null) {
  const locale = loc(fd);
  await requireEditor(locale);
  const id = uuidSchema.safeParse(fd.get("id"));
  const a = id.success ? args(id.data) : null;
  if (!a) throw new Error(`${fn}: invalid form`);
  const supabase = await createClient();
  const { error } = await supabase.rpc(fn, a);
  if (error) throw new Error(`${fn}: ${error.code}`);
  revalidatePath(`/${locale}/admin/pass`, "layout");
  return locale;
}
const other = (fd: FormData, key: string) => uuidSchema.safeParse(fd.get(key)).data;

export async function setPassState(fd: FormData) {
  await act(fd, "admin_pass_state", (id) => ({ p_pass: id, p_state: fd.get("state") === "test" ? "test" : "draft" }));
}
export async function deletePass(fd: FormData) {
  const locale = await act(fd, "admin_pass_delete", (id) => ({ p_pass: id }));
  redirect(`/${locale}/admin/pass`);
}
export async function invitePassMember(fd: FormData) {
  const tenant = other(fd, "tenant");
  await act(fd, "admin_pass_invite", (id) => (tenant ? { p_pass: id, p_tenant: tenant } : null));
}
export async function removePassMember(fd: FormData) {
  const tenant = other(fd, "tenant");
  await act(fd, "admin_pass_remove_member", (id) => (tenant ? { p_pass: id, p_tenant: tenant } : null));
}
export async function removePassReader(fd: FormData) {
  const reader = other(fd, "reader");
  await act(fd, "admin_pass_remove_reader", () => (reader ? { p_reader: reader } : null));
}

export async function addPassReader(_: EditorPassState, fd: FormData): Promise<EditorPassState> {
  const locale = loc(fd);
  await requireEditor(locale);
  const id = uuidSchema.safeParse(fd.get("id"));
  const email = emailSchema.safeParse(fd.get("email"));
  if (!id.success || !email.success) return { error: "Vérifie l'adresse e-mail." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_pass_reader", { p_pass: id.data, p_email: email.data });
  if (error) return { error: error.message === "too many" ? "50 lecteurs d'essai au plus. Retires-en un." : "L'adresse n'a pas été ajoutée. Vérifie-la et réessaie." };
  revalidatePath(`/${locale}/admin/pass/${id.data}`);
  return { ok: true };
}
