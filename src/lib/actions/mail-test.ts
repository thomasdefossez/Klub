"use server";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { canEditOffers, getMembership, requireUser } from "@/lib/dal";
import { emailConfigured, sendEmail } from "@/lib/email";
import { isSampleKind, type SampleKind } from "@/lib/mail-kinds";
import { sampleMail } from "@/lib/mail-samples";
import { sampleContext } from "@/lib/mail-sample-context";
import { adminClient } from "@/lib/supabase/admin";

export type MailTestState = { sent: SampleKind; to: string } | { error: "forbidden" | "unavailable" | "tooMany" | "failed" } | undefined;

// Le service d'envoi a un quota par jour, partagé avec les vrais e-mails (codes de connexion, relances) :
// 10 essais par média et 60 pour tout Klubo, sur 24 heures.
const PER_TENANT = 10;
const OVERALL = 60;
const ACTION = "mail.test";

async function tooMany(tenantId: string, extra: number) {
  const since = new Date(Date.now() - 86400_000).toISOString();
  const tests = () => adminClient().from("audit_log").select("id", { count: "exact", head: true }).eq("action", ACTION).gte("at", since);
  const [own, all] = await Promise.all([tests().eq("tenant_id", tenantId), tests()]);
  if (own.error || all.error) throw new Error("test count failed");
  return (own.count ?? 0) + extra > PER_TENANT || (all.count ?? 0) + extra > OVERALL;
}

/** Envoie l'exemple choisi à la personne connectée. L'adresse vient de sa session, jamais du formulaire. */
export async function sendTestMail(_: MailTestState, fd: FormData): Promise<MailTestState> {
  const l = fd.get("locale");
  const locale = isLocale(l) ? l : defaultLocale;
  const user = await requireUser(locale);
  const m = await getMembership();
  if (!m || !canEditOffers(m.role)) return { error: "forbidden" };
  const kind = fd.get("kind");
  if (!isSampleKind(kind)) return { error: "failed" };
  if (!emailConfigured() || !user.email || !user.email_confirmed_at) return { error: "unavailable" };
  try {
    if (await tooMany(m.tenant.id, 1)) return { error: "tooMany" };
    const { error } = await adminClient().from("audit_log").insert({ tenant_id: m.tenant.id, actor: user.id, action: ACTION, target: kind } as never);
    if (error) throw new Error(`test log ${error.code}`);
    if (await tooMany(m.tenant.id, 0)) return { error: "tooMany" }; // plusieurs clics au même instant
    const mail = await sampleMail(kind, locale, await sampleContext(m.tenant, user.email, locale));
    await sendEmail({ to: user.email, ...mail, subject: `[Test] ${mail.subject}` });
    return { sent: kind, to: user.email };
  } catch (e) {
    console.error("test mail failed", e instanceof Error ? e.message : "unknown");
    return { error: "failed" };
  }
}
