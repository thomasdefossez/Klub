"use server";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale, type Locale } from "@/i18n/routing";
import { adminClient } from "@/lib/supabase/admin";
import { askModel, assistantConfig, MAX_QUESTION, type Exchange } from "@/lib/assistant";
import { aiFailure } from "@/lib/brand-ai";
import { assistantFacts, pickAction, type AssistantAction } from "@/lib/assistant-facts";
import { brandEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { currentReader, loadAccount, readerUrls, siteBySlug } from "@/lib/reader-account";
import { nextOffer } from "@/lib/reader-plan";

// Assistant IA de l'espace abonné. La session du lecteur est relue à chaque appel ; les données viennent du serveur,
// jamais du navigateur (qui n'envoie que la question).

export type AssistantState = {
  messages: Exchange[];
  action?: AssistantAction | null;
  handed?: boolean;
  /** Question à remettre dans le champ après un échec */
  draft?: string;
  error?: "tooMany" | "unavailable" | "notSent";
};

async function context(fd: FormData) {
  const l = fd.get("locale");
  const locale: Locale = isLocale(l) ? l : defaultLocale;
  const site = await siteBySlug(fd.get("slug"));
  if (!site) return null;
  const [reader, urls, config] = await Promise.all([currentReader(site.tenantId), readerUrls(site, locale), assistantConfig(site.tenantId)]);
  if (!reader) redirect(urls.account); // session expirée : retour à la connexion
  return { locale, site, reader, urls, config };
}

export async function askAssistant(prev: AssistantState, fd: FormData): Promise<AssistantState> {
  const raw = fd.get("suggestion") ?? fd.get("question");
  const question = typeof raw === "string" ? raw.trim().slice(0, MAX_QUESTION) : "";
  const kept = { messages: prev.messages, handed: prev.handed };
  if (!question) return kept;
  const c = await context(fd);
  const failed = (error: "tooMany" | "unavailable"): AssistantState => ({ ...kept, error, draft: question });
  if (!c?.config) return failed("unavailable");

  const { data, error } = await adminClient().rpc("assistant_ask", { p_tenant: c.site.tenantId, p_subscriber: c.reader.id } as never);
  const slot = data as { status: "ok" | "off" | "quota" | "too_many"; id: string; messages: Exchange[] } | null;
  if (error || !slot) {
    console.error("assistant ask", error?.code ?? "empty");
    return failed("unavailable");
  }
  if (slot.status !== "ok") return failed(slot.status === "too_many" ? "tooMany" : "unavailable");

  try {
    const account = await loadAccount(c.site, c.reader);
    const offers = new Map(await Promise.all(account.subs.map(async (s) => [s.id, await nextOffer(c.site, s)] as const)));
    const { facts, actions } = assistantFacts({ ...account, offers, manualStatus: c.reader.gift ? `free access offered by the brand${c.reader.gift.until ? ` until ${c.reader.gift.until} included` : ", no end date"}: nothing to pay` : c.reader.paidUntil && c.reader.status === "active" ? `active, paid until ${c.reader.paidUntil.slice(0, 10)} through the brand's previous subscription tool; the previous card was not transferred, the page explains what to do to continue` : c.reader.status, canContact: emailConfigured(), now: new Date() });
    const reply = await askModel({ brand: c.site.name, locale: c.locale, knowledge: c.config.knowledge, facts, history: slot.messages, question });
    if (!reply) return failed("unavailable");
    const { data: saved, error: lost } = await adminClient().rpc("assistant_answer", { p_id: slot.id, p_question: question, p_answer: reply.answer } as never);
    if (lost || !saved) throw new Error("answer not saved");
    // Nouvelle conversation (plus de 30 minutes) : elle peut être transmise à son tour
    return { messages: saved as Exchange[], action: pickAction(actions, reply.button), handed: slot.messages.length ? prev.handed : false };
  } catch (e) {
    console.error("assistant failed", aiFailure(e));
    return failed("unavailable");
  }
}

/** Envoie la conversation à l'équipe du média, une fois, à la demande du lecteur : par e-mail, et dans « Demandes » si le média a l'option « tickets ». */
export async function handOver(prev: AssistantState, fd: FormData): Promise<AssistantState> {
  const c = await context(fd);
  if (!c?.config || !emailConfigured()) return { ...prev, error: "notSent" };
  const db = adminClient();
  const { data, error } = await db.rpc("assistant_hand_over", { p_tenant: c.site.tenantId, p_subscriber: c.reader.id, p_locale: c.locale } as never).maybeSingle();
  if (error) {
    console.error("assistant hand over", error.code);
    return { ...prev, error: "notSent" };
  }
  const handed: AssistantState = { ...prev, action: null, handed: true, error: undefined };
  const conv = data as { id: string; request_id: string | null; messages: Exchange[] } | null;
  if (!conv) return handed; // déjà transmise
  try {
    const { data: tenant } = await db.from("tenants").select("locale").eq("id", c.site.tenantId).maybeSingle();
    const own = (tenant as { locale: string } | null)?.locale;
    const locale = isLocale(own) ? own : c.locale;
    const t = await getTranslations({ locale, namespace: "mail.handover" });
    const paragraphs = [t(conv.request_id ? "intro" : "introMail", { email: c.reader.email }), ...conv.messages.flatMap((m) => [`${t("reader")} : ${m.q}`, `${t("assistant")} : ${m.a}`])];
    const title = t("title");
    const footer = t("footer", { brand: c.site.name });
    const cta = conv.request_id ? { label: t("cta"), url: `${env().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")}/${locale}/app/requests/${conv.request_id}` } : undefined;
    await sendEmail({
      to: c.config.supportEmail,
      replyTo: c.reader.email,
      fromName: c.site.name,
      subject: t("subject", { email: c.reader.email }),
      text: [title, "", ...paragraphs, ...(cta ? ["", `${cta.label} : ${cta.url}`] : []), "", footer].join("\n"),
      html: brandEmailHtml({ brand: c.site.name, logo: null, color: "#111111", title, paragraphs, cta, footer }),
    });
  } catch (e) {
    console.error("assistant hand over email", e instanceof Error ? e.message : "unknown");
    // Avec l'option, la demande est enregistrée et visible : seul l'e-mail d'alerte manque. Sans elle, rien n'est arrivé.
    if (!conv.request_id) {
      await db.from("assistant_conversations").update({ handed_at: null } as never).eq("id", conv.id);
      return { ...prev, error: "notSent" };
    }
  }
  return handed;
}
