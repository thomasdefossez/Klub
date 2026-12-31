import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { isLocale, intlLocale } from "@/i18n/routing";
import { canEditOffers, canEditSubscribers, requireTenant } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { newSiteKey } from "@/lib/paywall";
import { paywallSettings, subscribeUrl } from "@/lib/paywall-config";
import { emailIssues } from "@/lib/email";
import { Copy } from "@/components/DomainCard";
import { PaywallStudio } from "@/components/PaywallStudio";
import { NewsletterCard } from "@/components/NewsletterCard";
import { giftStats } from "@/lib/gifts";
import { newsletterCount } from "@/lib/newsletter";
import { PaywallSecret } from "@/components/PaywallSecret";

type KeyRow = { site_key: string; secret_hint: string | null; secret_created_at: string | null };

async function keys(tenantId: string): Promise<KeyRow> {
  const supabase = await createClient();
  const { data } = await supabase.from("paywall_keys").select("site_key, secret_hint, secret_created_at").eq("tenant_id", tenantId).maybeSingle();
  if (data) return data as KeyRow;
  // Première visite : la clé publique est créée par le serveur (elle n'ouvre aucun droit à elle seule).
  const row = { tenant_id: tenantId, site_key: newSiteKey() };
  await adminClient().from("paywall_keys").upsert(row as never, { onConflict: "tenant_id", ignoreDuplicates: true });
  const { data: again } = await supabase.from("paywall_keys").select("site_key, secret_hint, secret_created_at").eq("tenant_id", tenantId).maybeSingle();
  return (again as KeyRow) ?? { site_key: row.site_key, secret_hint: null, secret_created_at: null };
}

function Snippet({ code }: { code: string }) {
  return (
    <div className="snippet">
      <pre><code>{code}</code></pre>
      <Copy text={code} />
    </div>
  );
}

export default async function PaywallPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { tenant, role } = await requireTenant(locale);
  const t = await getTranslations({ locale });
  const k = await keys(tenant.id);
  const settings = await paywallSettings(tenant.id);
  const signups = canEditSubscribers(role) ? await newsletterCount(tenant.id) : 0;
  const gifts = await giftStats(tenant.id);
  const issues = emailIssues();
  const base = env().NEXT_PUBLIC_SITE_URL;
  const script = `<script src="${base}/paywall.js" data-site="${k.site_key}" data-lang="${locale}" defer></script>`;
  const accountUrl = `${await subscribeUrl({ tenantId: tenant.id, name: tenant.name, slug: tenant.slug }, locale)}/account`;
  const accountLink = `<a href="${accountUrl}">${t("reader.link")}</a>`;
  const markup = `<article data-klubo-locked>\n  …\n</article>`;
  const curl = `curl ${base}/api/paywall/access \\\n  -H "Authorization: Bearer $KLUBO_SECRET_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"token":"<cookie klubo_token>","visitor":"<cookie klubo_visitor>","page":"/politique/budget","referrer":"https://www.google.fr/"}'\n\n# → {"access":true,"status":"active","plan":"month","expires":"…"}\n# → {"access":true,"reason":"free","visitor":"…"}   (cookie klubo_visitor)\n# → {"access":false,"reason":"limit"}`;
  const php = `<?php\n// Avant tout affichage : la fonction peut poser un cookie.\nfunction klubo_access(): bool {\n  $ch = curl_init('${base}/api/paywall/access');\n  curl_setopt_array($ch, [\n    CURLOPT_POST => true,\n    CURLOPT_RETURNTRANSFER => true,\n    CURLOPT_TIMEOUT => 3,\n    CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . getenv('KLUBO_SECRET_KEY'), 'Content-Type: application/json'],\n    CURLOPT_POSTFIELDS => json_encode([\n      'token' => $_COOKIE['klubo_token'] ?? '',\n      'visitor' => $_COOKIE['klubo_visitor'] ?? '',\n      'page' => $_SERVER['REQUEST_URI'],\n      'referrer' => $_SERVER['HTTP_REFERER'] ?? '',\n    ]),\n  ]);\n  $res = json_decode(curl_exec($ch) ?: '{}', true);\n  if (!empty($res['visitor'])) {\n    setcookie('klubo_visitor', $res['visitor'], ['expires' => time() + 31536000, 'path' => '/', 'secure' => true, 'samesite' => 'Lax']);\n  }\n  return !empty($res['access']);\n}\n// echo klubo_access() ? $article_complet : $chapeau;`;
  const node = `async function kluboAccess(req, res) {\n  const r = await fetch("${base}/api/paywall/access", {\n    method: "POST",\n    headers: { Authorization: \`Bearer \${process.env.KLUBO_SECRET_KEY}\`, "Content-Type": "application/json" },\n    body: JSON.stringify({\n      token: req.cookies?.klubo_token,\n      visitor: req.cookies?.klubo_visitor,\n      page: req.originalUrl,\n      referrer: req.get("referer"),\n    }),\n    signal: AbortSignal.timeout(3000),\n  }).catch(() => null);\n  if (!r?.ok) return false;\n  const { access, visitor } = await r.json();\n  if (visitor) res.cookie("klubo_visitor", visitor, { maxAge: 31536000000, path: "/", secure: true, sameSite: "lax" });\n  return access === true;\n}`;
  const consent = `<script>\n  // kluboChoice(true) / kluboChoice(false)\n  function kluboChoice(ok) {\n    window.kluboConsent = ok;\n    if (window.Klubo) Klubo.consent(ok);\n  }\n</script>`;
  const date = k.secret_created_at ? new Intl.DateTimeFormat(intlLocale[locale], { dateStyle: "long" }).format(new Date(k.secret_created_at)) : "";

  return (
    <>
      <div className="row between">
        <div className="stack" style={{ gap: 6 }}>
          <h1 style={{ fontSize: "clamp(26px,3.4vw,36px)" }}>{t("nav.paywall")}</h1>
          <p className="lead">{t("paywall.title")}</p>
        </div>
        <Link className="ghost" href={`/${locale}/reader`}>{t("walk.open")}</Link>
      </div>
      {issues.length > 0 && (
        <div className="msg">
          <p style={{ margin: 0 }}>{t("paywall.emailMissing")}</p>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontWeight: 400 }}>
            {issues.map((i) => <li key={i}>{t(`paywall.issue.${i}`)}</li>)}
          </ul>
        </div>
      )}

      <PaywallStudio
        initial={settings}
        defaults={{ headline: t("pw.headline"), message: t("pw.sub", { brand: tenant.name }), button: t("pw.subscribe"), nl_headline: t("pw.nlHeadline") }}
        canEdit={canEditOffers(role)}
        gifts={gifts}
      />
      {canEditSubscribers(role) && (settings.mode === "newsletter" || settings.gift_per_month > 0 || signups > 0 || !!gifts?.readers) && <NewsletterCard count={signups} forget={signups > 0 || !!gifts?.readers} />}

      {/* Pour le développeur du média : ouvert tant que la clé secrète n'existe pas, donc tant que rien n'est installé */}
      <details className="box domain" id="install" open={!k.secret_hint}>
        <summary className="row between"><h2>{t("paywall.install")}</h2><span className="s domain-toggle">{t("paywall.installToggle")}</span></summary>
        <div className="install">
        <p>{t("paywall.lead")}</p>
        <section>
        <div className="stack" style={{ gap: 6 }}>
          <strong>{t("paywall.siteKey")}</strong>
          <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <code className="key">{k.site_key}</code>
            <Copy text={k.site_key} />
          </div>
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <strong>{t("paywall.secretKey")}</strong>
          <p className="hint">{k.secret_hint ? t("paywall.secretHint", { date, hint: k.secret_hint }) : t("paywall.secretNone")}</p>
          <PaywallSecret hasSecret={!!k.secret_hint} canEdit={canEditOffers(role)} />
        </div>
        </section>
        <section>
        <h3>{t("paywall.step1Title")}</h3>
        <p>{t("paywall.step1Lead")}</p>
        <Snippet code={script} />
        <Snippet code={markup} />
        </section>
        <section>
        <h3>{t("paywall.step2Title")}</h3>
        <p>{t("paywall.step2Lead")}</p>
        <Snippet code={curl} />
        <details><summary>PHP</summary><Snippet code={php} /></details>
        <details><summary>Node.js</summary><Snippet code={node} /></details>
        <p className="hint">{t("paywall.whyServer")}</p>
        </section>
        <section>
        <h3>{t("paywall.step3Title")}</h3>
        <p>{t("paywall.step3Lead")}</p>
        </section>
        <section>
        <h3>{t("paywall.step4Title")}</h3>
        <p>{t("paywall.step4Lead")}</p>
        <Snippet code={accountLink} />
        </section>
        <section>
        <h3>{t("paywall.step5Title")}</h3>
        <p>{t("paywall.step5Lead")}</p>
        <Snippet code={consent} />
        <p className="hint">{t("paywall.step5Hint")}</p>
        </section>
        </div>
      </details>
    </>
  );
}
