"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, getMembership } from "@/lib/dal";
import { sendSubscriberEmail } from "@/lib/subscriber-emails";
import { createClient } from "@/lib/supabase/server";
import { emailSchema, uuidSchema } from "@/lib/validation";

export type FreeValues = { email: string; first_name: string; last_name: string; until: string };
type FreeError = "email" | "taken" | "date" | "tooMany" | "failed";
export type FreeState = { error: FreeError; /** saisie à remettre dans le formulaire */ typed: FreeValues } | undefined;

const person = z.string().trim().max(60);
/** Vide : sans date de fin */
const untilSchema = z.union([z.literal("").transform(() => null), z.iso.date()]);
/** Refus de la base (free_access_offer, free_access_until) et message à montrer */
const REFUSED: Record<string, FreeError> = { email: "email", taken: "taken", date: "date", "too many": "tooMany" };

// Rôle vérifié ici ; la base le revérifie à chaque écriture.
async function context(fd: FormData) {
  const locale = fd.get("locale");
  const m = await getMembership();
  return isLocale(locale) && m && canEditSubscribers(m.role) ? { locale, tid: m.tenant.id, base: `/${locale}/app/subscribers`, supabase: await createClient() } : null;
}

/** Ouvre l'accès sans paiement, puis explique à la personne, par e-mail, comment se connecter. */
export async function offerAccess(_: FreeState, fd: FormData): Promise<FreeState> {
  const text = (k: keyof FreeValues) => String(fd.get(k) ?? "").slice(0, 200);
  const typed: FreeValues = { email: text("email"), first_name: text("first_name"), last_name: text("last_name"), until: text("until") };
  const c = await context(fd);
  if (!c) return { error: "failed", typed };
  const email = emailSchema.safeParse(typed.email);
  if (!email.success) return { error: "email", typed };
  const until = untilSchema.safeParse(typed.until);
  if (!until.success) return { error: "date", typed };
  const [first, last] = [person.safeParse(typed.first_name), person.safeParse(typed.last_name)];
  if (!first.success || !last.success) return { error: "failed", typed };
  const { data: id, error } = await c.supabase.rpc("free_access_offer", { p_tenant: c.tid, p_email: email.data, p_first: first.data, p_last: last.data, p_until: until.data });
  if (error) return { error: REFUSED[error.message] ?? "failed", typed };
  // Un ancien abonné peut recevoir un accès plusieurs fois : la référence change à chaque offre
  const mail = await sendSubscriberEmail({ tenantId: c.tid, subscriberId: id, kind: "offered", ref: `${id}:${Date.now()}`, locale: c.locale, until: until.data });
  revalidatePath(c.base, "layout");
  redirect(`${c.base}/${id}?n=${mail === "sent" ? "offered" : "offeredNoMail"}`);
}

/** Nouvelle date de fin. Un accès arrivé à son terme se rouvre. */
export async function changeFreeUntil(_: { error: FreeError } | undefined, fd: FormData): Promise<{ error: FreeError } | undefined> {
  const c = await context(fd);
  const id = uuidSchema.safeParse(fd.get("id"));
  const until = untilSchema.safeParse(fd.get("until"));
  if (!c || !id.success) return { error: "failed" };
  if (!until.success) return { error: "date" };
  const { error } = await c.supabase.rpc("free_access_until", { p_tenant: c.tid, p_subscriber: id.data, p_until: until.data });
  if (error) return { error: REFUSED[error.message] ?? "failed" };
  revalidatePath(c.base, "layout");
}
