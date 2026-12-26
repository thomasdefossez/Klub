import { getFormatter, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { setReminders } from "@/lib/actions/reminders";
import { canEditOffers, type Role } from "@/lib/dal";
import { remindersReady } from "@/lib/payment-reminders";
import { createClient } from "@/lib/supabase/server";
import { Submit } from "@/components/Submit";

// Relances de paiement : une ligne (allumé/coupé + résultat des 30 derniers jours), le détail se déplie.
export async function RemindersCard({ tenantId, role, locale }: { tenantId: string; role: Role; locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "rem" });
  const f = await getFormatter({ locale });
  const supabase = await createClient();
  const since = new Date();
  since.setDate(since.getDate() - 30);
  const [tenantQ, openQ, wonQ] = await Promise.all([
    supabase.from("tenants").select("reminders_enabled").eq("id", tenantId).maybeSingle(),
    supabase.from("payment_reminders").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("status", "open"),
    supabase.from("payment_reminders").select("amount_cents").eq("tenant_id", tenantId).eq("status", "recovered").gte("closed_at", since.toISOString()),
  ]);
  if (!tenantQ.data) return null;
  const on = (tenantQ.data as { reminders_enabled: boolean }).reminders_enabled;
  const won = ((wonQ.data ?? []) as { amount_cents: number }[]).reduce((x, r) => x + r.amount_cents, 0);
  return (
    <details className="box domain">
      <summary className="row between">
        <span className="row" style={{ gap: 10 }}>
          <b>{t("title")}</b>
          <span className={`tag ${on ? "active" : ""}`}>{on ? t("on") : t("off")}</span>
        </span>
        <span className="row" style={{ gap: 14 }}>
          <span className="s">{t("stats", { n: openQ.count ?? 0, amount: f.number(won / 100, { style: "currency", currency: "EUR" }) })}</span>
          <span className="s domain-toggle">{t(canEditOffers(role) ? "manage" : "details")}</span>
        </span>
      </summary>
      <div className="stack" style={{ gap: 12, marginTop: 12 }}>
        <p className="s" style={{ margin: 0 }}>{t("how")}</p>
        {on && !remindersReady() && <p className="msg err" style={{ margin: 0 }}>{t("notReady")}</p>}
        {canEditOffers(role) ? (
          <form action={setReminders}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="on" value={on ? "0" : "1"} />
            <Submit className="ghost">{on ? t("turnOff") : t("turnOn")}</Submit>
          </form>
        ) : <p className="note" style={{ margin: 0 }}>{t("readonly")}</p>}
      </div>
    </details>
  );
}
