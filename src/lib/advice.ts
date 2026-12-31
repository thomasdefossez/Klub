import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getTranslations } from "next-intl/server";
import type Stripe from "stripe";
import { defaultLocale, intlLocale, isLocale, type Locale } from "@/i18n/routing";
import { chooseAdvice, mondayOf, REPEAT_WEEKS, weeksBefore, type Advice, type Expiry, type Fact } from "@/lib/advice-rules";
import { BRAND_DEFAULT } from "@/lib/brand";
import { brandEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { parisDay } from "@/lib/options-rules";
import { stripeLive } from "@/lib/server-env";
import { stripe } from "@/lib/stripe";
import { adminClient } from "@/lib/supabase/admin";
import { uuidSchema } from "@/lib/validation";

// Conseil du lundi : un e-mail aux propriétaires et admins de chaque média, avec une seule action et ce qu'elle peut rapporter.
// Rien ne part quand les données du média ne montrent rien de neuf.

/** Brevo gratuit : 300 e-mails par jour, partagés avec les codes de connexion et les relances des abonnés, plus importants. */
const MAX_EMAILS = 100;

type Person = { userId: string; email: string };
type Media = { id: string; name: string; locale: Locale; people: Person[] };

const site = () => env().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");

// ---------- Lien « Ne plus recevoir » : sans connexion, propre à une personne et à un média ----------
const sign = (tenantId: string, userId: string) => createHmac("sha256", (process.env.CRON_SECRET ?? "").trim()).update(`advice-stop:${tenantId}:${userId}`).digest("base64url");
const stopUrl = (tenantId: string, userId: string, locale: Locale) => `${site()}/api/advice/stop?t=${tenantId}.${userId}.${sign(tenantId, userId)}&l=${locale}`;

export function readStopToken(token: unknown): { tenantId: string; userId: string } | null {
  if (typeof token !== "string" || (process.env.CRON_SECRET ?? "").trim().length < 16) return null;
  const [tenantId, userId, mac, ...rest] = token.split(".");
  if (rest.length || !mac || !uuidSchema.safeParse(tenantId).success || !uuidSchema.safeParse(userId).success) return null;
  const a = Buffer.from(mac), b = Buffer.from(sign(tenantId, userId));
  return a.length === b.length && timingSafeEqual(a, b) ? { tenantId, userId } : null;
}

export async function setAdviceEmail(tenantId: string, userId: string, on: boolean): Promise<boolean> {
  const { error } = await adminClient().from("memberships").update({ advice_email: on } as never).eq("tenant_id", tenantId).eq("user_id", userId);
  if (error) console.error("advice email switch", error.code);
  return !error;
}

// ---------- L'e-mail ----------
export async function adviceMail(a: Advice, m: { id: string; name: string; locale: Locale }, userId: string) {
  const t = await getTranslations({ locale: m.locale, namespace: "advice" });
  const n = a.ids.length;
  const amount = new Intl.NumberFormat(intlLocale[m.locale], { style: "currency", currency: "EUR", minimumFractionDigits: a.amountCents % 100 ? 2 : 0 }).format(a.amountCents / 100);
  const title = t("title", { amount });
  const paragraphs = [t(`why.${a.kind}`, { n }), t(`do.${a.kind}`, { n }), t(a.kind === "unpaid" || a.kind === "reminders" ? "how.due" : "how.next")];
  const cta = { label: t("cta"), url: `${site()}/${m.locale}/app/advice` };
  const footer = t("footer", { brand: m.name });
  const stop = { label: t("stop"), url: stopUrl(m.id, userId, m.locale) };
  return {
    fromName: "Klubo",
    subject: t(`subject.${a.kind}`, { n, amount }),
    text: [title, "", ...paragraphs.flatMap((p) => [p, ""]), `${cta.label} : ${cta.url}`, "", footer, `${stop.label} : ${stop.url}`].join("\n"),
    html: brandEmailHtml({ brand: "Klubo", logo: null, color: BRAND_DEFAULT.primary_color, title, paragraphs, cta, footer, stop }),
  };
}

// ---------- Le passage du lundi ----------
/** Date d'expiration de la carte qui paiera chaque renouvellement Stripe des 30 prochains jours. */
async function stripeExpiries(account: string, now: number): Promise<Map<string, Expiry>> {
  const out = new Map<string, Expiry>();
  const from = Math.floor(now / 1000);
  const list = stripe().subscriptions.list(
    { status: "active", current_period_end: { gte: from, lte: from + 31 * 86400 }, limit: 100, expand: ["data.default_payment_method", "data.customer.invoice_settings.default_payment_method"] },
    { stripeAccount: account },
  );
  for await (const s of list) {
    const customer = typeof s.customer === "object" && !s.customer.deleted ? s.customer : null;
    const pm = (s.default_payment_method ?? customer?.invoice_settings.default_payment_method) as Stripe.PaymentMethod | string | null | undefined;
    if (pm && typeof pm === "object" && pm.card) out.set(s.id, { month: pm.card.exp_month, year: pm.card.exp_year });
  }
  return out;
}

async function mediaToAdvise(): Promise<Media[]> {
  const { data, error } = await adminClient()
    .from("memberships")
    .select("user_id, profiles(email), tenants!inner(id, name, locale, suspended_at)")
    .in("role", ["owner", "admin"])
    .eq("advice_email", true)
    .is("tenants.suspended_at", null)
    .order("tenant_id")
    .limit(1000);
  if (error) throw new Error(error.message);
  const out = new Map<string, Media>();
  for (const r of (data ?? []) as unknown as { user_id: string; profiles: { email: string } | null; tenants: { id: string; name: string; locale: string } }[]) {
    const email = r.profiles?.email;
    if (!email || email.endsWith("@example.com")) continue;
    const { id, name, locale } = r.tenants;
    const m = out.get(id) ?? { id, name, locale: isLocale(locale) ? locale : defaultLocale, people: [] };
    m.people.push({ userId: r.user_id, email });
    out.set(id, m);
  }
  return [...out.values()];
}

async function adviseOne(m: Media, week: string, now: number): Promise<number> {
  const db = adminClient();
  const [factsQ, pastQ, accountQ] = await Promise.all([
    db.rpc("advice_facts", { p_tenant: m.id } as never),
    db.from("weekly_advice").select("week, kind, subscriber_ids").eq("tenant_id", m.id).gt("week", weeksBefore(week, REPEAT_WEEKS)),
    db.from("stripe_accounts").select("account_id").eq("tenant_id", m.id).eq("livemode", stripeLive()).maybeSingle(),
  ]);
  const failed = factsQ.error ?? pastQ.error ?? accountQ.error;
  if (failed) throw new Error(failed.message);
  const past = (pastQ.data ?? []) as { week: string; kind: string; subscriber_ids: string[] }[];
  if (past.some((p) => p.week === week)) return 0; // déjà fait cette semaine
  const facts = (factsQ.data ?? []) as Fact[];
  const account = (accountQ.data as { account_id: string } | null)?.account_id;
  // Stripe ne répond pas : on se passe des cartes, le reste du conseil tient toujours
  const cards = account && facts.some((f) => f.kind === "renewal" && f.stripe)
    ? await stripeExpiries(account, now).catch((e) => { console.error("weekly advice: cards", e instanceof Error ? e.name : "unknown"); return new Map<string, Expiry>(); })
    : new Map<string, Expiry>();
  const advice = chooseAdvice(facts, cards, past);
  if (!advice) return 0;

  // La ligne est réservée avant l'envoi : deux passages en même temps n'écrivent pas deux fois
  const { error } = await db.from("weekly_advice").insert({ tenant_id: m.id, week, kind: advice.kind, amount_cents: advice.amountCents, subscriber_ids: advice.ids } as never);
  if (error?.code === "23505") return 0;
  if (error) throw new Error(error.message);
  let sent = 0;
  for (const p of m.people) {
    try {
      await sendEmail({ to: p.email, ...(await adviceMail(advice, m, p.userId)) });
      sent++;
    } catch (e) {
      console.error("weekly advice email failed", e instanceof Error ? e.message : "unknown");
    }
  }
  if (!sent) await db.from("weekly_advice").delete().eq("tenant_id", m.id).eq("week", week); // rien reçu : ce conseil pourra repartir
  return sent;
}

export async function runWeeklyAdvice(now = Date.now(), budgetMs = 240_000) {
  const stats = { media: 0, emails: 0, failed: 0, postponed: 0 };
  if (!emailConfigured()) return stats;
  const week = mondayOf(parisDay(new Date(now)));
  const start = Date.now();
  for (const m of await mediaToAdvise()) {
    if (stats.emails + m.people.length > MAX_EMAILS || Date.now() - start > budgetMs) {
      stats.postponed++;
      continue;
    }
    try {
      const sent = await adviseOne(m, week, now);
      if (sent) stats.media++;
      stats.emails += sent;
    } catch (e) {
      stats.failed++; // un média en erreur ne bloque pas les autres
      console.error("weekly advice failed", e instanceof Error ? e.message : "unknown");
    }
  }
  if (stats.postponed) console.warn("weekly advice: daily limit reached, media left out", stats.postponed);
  return stats;
}
