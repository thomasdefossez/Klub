import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale, intlLocale } from "@/i18n/routing";
import { adminClient } from "@/lib/supabase/admin";
import { missingServerVars, stripeConfigured } from "@/lib/server-env";
import { CheckoutButton } from "@/components/CheckoutButton";
import { LangSwitch } from "@/components/LangSwitch";

export const metadata: Metadata = { robots: { index: false } };

// Page d'abonnement publique d'un client. Lecture serveur strictement limitée au nom et aux formules actives.
export default async function PublicPage({ params, searchParams }: { params: Promise<{ locale: string; slug: string }>; searchParams: Promise<{ ok?: string }> }) {
  const { locale, slug } = await params;
  if (!isLocale(locale) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) notFound();
  if (!stripeConfigured()) {
    console.error("public page: payments not configured, missing", missingServerVars().join(", "));
    notFound();
  }
  const { ok } = await searchParams;
  const t = await getTranslations({ locale });
  const db = adminClient();
  const { data: tenant, error } = await db.from("tenants").select("id, name").eq("slug", slug).maybeSingle();
  if (error) console.error("public page: tenant lookup failed", error.code, error.message);
  if (!tenant) notFound();
  const tid = (tenant as { id: string }).id;
  const [{ data: acc }, { data: offers }] = await Promise.all([
    db.from("stripe_accounts").select("charges_enabled").eq("tenant_id", tid).maybeSingle(),
    db.from("offers").select("kind, price_cents").eq("tenant_id", tid).eq("active", true).in("kind", ["month", "year"]).gt("price_cents", 0),
  ]);
  const open = !!(acc as { charges_enabled: boolean } | null)?.charges_enabled;
  const fmt = new Intl.NumberFormat(intlLocale[locale], { style: "currency", currency: "EUR" });
  const list = ((offers ?? []) as { kind: "month" | "year"; price_cents: number }[]).sort((a) => (a.kind === "month" ? -1 : 1));
  return (
    <div className="wrap">
      <header className="top"><span className="logo">{(tenant as { name: string }).name}</span><LangSwitch /></header>
      <main className="stack" style={{ marginTop: 36, maxWidth: 820 }}>
        {ok ? (
          <>
            <h1>{t("pub.thanksTitle")}</h1>
            <p className="lead">{t("pub.thanksLead")}</p>
          </>
        ) : (
          <>
            <h1>{t("pub.title", { brand: (tenant as { name: string }).name })}</h1>
            <p className="lead">{t("pub.lead")}</p>
            {!open || list.length === 0 ? (
              <p className="msg">{t("pub.soon")}</p>
            ) : (
              <div className="offers">
                {list.map((o) => (
                  <div className="offer" key={o.kind}>
                    <b>{t(`offer.${o.kind}`)}</b>
                    <span><span className="price">{fmt.format(o.price_cents / 100)}</span> <span className="s">{t(o.kind === "month" ? "pub.perMonth" : "pub.perYear")}</span></span>
                    <span className="s">{t(`offerDesc.${o.kind}`)}</span>
                    <CheckoutButton slug={slug} kind={o.kind} label={t("pub.subscribe")} />
                  </div>
                ))}
              </div>
            )}
            <p className="note">{t("pub.secure")}</p>
          </>
        )}
      </main>
    </div>
  );
}
