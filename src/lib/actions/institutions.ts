"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { isLocale } from "@/i18n/routing";
import { canEditSubscribers, getMembership } from "@/lib/dal";
import { parseDomains } from "@/lib/institutions-rules";
import { createClient } from "@/lib/supabase/server";
import { emailSchema, uuidSchema } from "@/lib/validation";

const FIELDS = ["name", "first_name", "last_name", "email", "domains", "seats", "ends_on", "offer"] as const;
export type OrganizationValues = Record<(typeof FIELDS)[number], string>;
export type OrganizationState = { error?: "name" | "email" | "emailTaken" | "domains" | "public" | "taken" | "seats" | "date" | "failed"; /** saisie à remettre dans le formulaire */ typed?: OrganizationValues } | undefined;

// Rôle vérifié ici ; la base revérifie le rôle et l'option à chaque écriture.
async function context(fd: FormData) {
  const locale = fd.get("locale");
  const m = await getMembership();
  if (!isLocale(locale) || !m || !canEditSubscribers(m.role)) return null;
  const id = uuidSchema.safeParse(fd.get("id"));
  return { tid: m.tenant.id, id: id.success ? id.data : null, base: `/${locale}/app/subscribers`, supabase: await createClient() };
}

const seatsSchema = z.union([z.literal("").transform(() => null), z.coerce.number().int().min(1).max(1_000_000)]);
const person = z.string().trim().max(60);
/** Refus de la base (institution_save) et message à montrer */
const REFUSED = { "public domain": "public", "domain taken": "taken", "email taken": "emailTaken", email: "email", date: "date", domains: "domains" } as const;

/** Crée (sans id) ou modifie un abonné de type « organisation » et sa licence. */
export async function saveOrganization(_: OrganizationState, fd: FormData): Promise<OrganizationState> {
  const c = await context(fd);
  const typed = Object.fromEntries(FIELDS.map((k) => [k, String(fd.get(k) ?? "").slice(0, 2000)])) as OrganizationValues;
  if (!c) return { error: "failed", typed };
  const name = z.string().trim().min(1).max(80).safeParse(typed.name);
  if (!name.success) return { error: "name", typed };
  const email = emailSchema.safeParse(typed.email);
  if (!email.success) return { error: "email", typed };
  const domains = parseDomains(typed.domains);
  if (!domains) return { error: "domains", typed };
  const seats = seatsSchema.safeParse(typed.seats.replace(/\s/g, ""));
  if (!seats.success) return { error: "seats", typed };
  const end = z.iso.date().safeParse(typed.ends_on);
  if (!end.success) return { error: "date", typed };
  const [first, last, offer] = [person.safeParse(typed.first_name), person.safeParse(typed.last_name), uuidSchema.safeParse(typed.offer)];
  if (!first.success || !last.success) return { error: "failed", typed };
  const { data, error } = await c.supabase.rpc("institution_save", {
    p_tenant: c.tid, p_subscriber: c.id, p_name: name.data, p_email: email.data, p_first: first.data, p_last: last.data,
    p_domains: domains, p_seats: seats.data, p_ends_on: end.data, p_offer: offer.success ? offer.data : null,
  });
  if (error) return { error: REFUSED[error.message as keyof typeof REFUSED] ?? "failed", typed };
  if (!c.id) redirect(`${c.base}/${data}`);
  revalidatePath(c.base, "layout");
}

export async function extendLicence(_: { error: true } | undefined, fd: FormData): Promise<{ error: true } | undefined> {
  const c = await context(fd);
  if (!c?.id) return { error: true };
  const { error } = await c.supabase.rpc("institution_extend", { p_tenant: c.tid, p_subscriber: c.id });
  if (error) return { error: true };
  revalidatePath(c.base, "layout");
}
