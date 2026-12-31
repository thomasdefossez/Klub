import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { switchAdvice } from "@/lib/actions/advice";
import { getUser } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { Submit } from "@/components/Submit";

/** « Mon compte » : recevoir ou non le conseil du lundi. Pour ceux qui le reçoivent : propriétaire et admins. */
export async function AdviceCard({ tenantId, locale }: { tenantId: string; locale: Locale }) {
  const [t, user, supabase] = await Promise.all([getTranslations({ locale, namespace: "advice" }), getUser(), createClient()]);
  if (!user) return null;
  const [mine, last] = await Promise.all([
    supabase.from("memberships").select("advice_email").eq("tenant_id", tenantId).eq("user_id", user.id).maybeSingle(),
    supabase.from("weekly_advice").select("week").eq("tenant_id", tenantId).limit(1),
  ]);
  if (!mine.data) return null;
  const on = (mine.data as { advice_email: boolean }).advice_email;
  return (
    <section className="box" id="advice">
      <div>
        <div className="row between"><h2>{t("card.title")}</h2><span className={`tag ${on ? "active" : ""}`}>{t(on ? "card.on" : "card.off")}</span></div>
        <p className="hint">{t("card.lead")}</p>
      </div>
      <div className="row">
        <form action={switchAdvice}>
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="on" value={on ? "0" : "1"} />
          <Submit className="ghost">{t(on ? "card.turnOff" : "card.turnOn")}</Submit>
        </form>
        {!!last.data?.length && <Link className="ghost" href={`/${locale}/app/advice`}>{t("card.see")}</Link>}
      </div>
    </section>
  );
}
