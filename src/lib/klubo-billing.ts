import "server-only";
import Stripe from "stripe";
import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale, type Locale } from "@/i18n/routing";
import { adminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { stripeConfigured, stripeLive } from "@/lib/server-env";
import { stripe } from "@/lib/stripe";
import { monthlyCost } from "@/lib/pricing";
import { toPricing } from "@/lib/pricing-server";
import { invoiceLines, monthOf, parisDay, totalCents, type CatalogOption, type Charge, type InvoiceLine, type TenantOption } from "@/lib/options-rules";

// Ce que Klubo prélève à ses propres clients (les médias), sur le compte Stripe de Klubo : options et abonnés actifs.
// Rien à voir avec les paiements des lecteurs, qui vont directement sur le compte Stripe de chaque média.
type Db = ReturnType<typeof adminClient>;

export const billingLive = stripeLive;
/** Ouvert avec une clé Stripe de test. Avec une vraie clé, il faut en plus l'accord explicite KLUBO_BILLING_LIVE=1. */
export const billingOpen = () => stripeConfigured() && (!billingLive() || process.env.KLUBO_BILLING_LIVE === "1");

const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : x?.id ?? null);
const check = <T>({ data, error }: { data: T; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data;
};

/** Page Stripe où le propriétaire enregistre une carte ou un IBAN (selon les moyens activés dans Stripe). Rien n'est débité. */
export async function paymentMethodUrl(p: { tenantId: string; name: string; email: string; locale: Locale }): Promise<string> {
  const db = adminClient();
  const live = billingLive();
  const row = check(await db.from("klubo_billing").select("customer_id, livemode").eq("tenant_id", p.tenantId).maybeSingle()) as { customer_id: string; livemode: boolean } | null;
  let customer = row && row.livemode === live ? row.customer_id : null;
  if (!customer) {
    // Pas encore de fiche, ou une fiche de l'autre mode (test ou réel), inutilisable ici
    const c = await stripe().customers.create(
      { email: p.email, name: p.name, preferred_locales: [p.locale], metadata: { klubo_tenant_id: p.tenantId } },
      { idempotencyKey: `klubo-customer-${p.tenantId}-${p.email}-${p.locale}` },
    );
    customer = c.id;
    // Passage au réel : une option exige un moyen de paiement du bon mode, donc tout montant en attente ici date du test.
    if (live && row) check(await db.from("klubo_charges").delete().eq("tenant_id", p.tenantId).is("invoice_id", null));
    check(await db.from("klubo_billing").upsert({ tenant_id: p.tenantId, customer_id: customer, livemode: live, method_label: null, updated_at: new Date().toISOString() } as never));
  }
  const base = env().NEXT_PUBLIC_SITE_URL;
  const session = await stripe().checkout.sessions.create({
    mode: "setup",
    customer,
    currency: "eur",
    locale: p.locale,
    billing_address_collection: "required",
    success_url: `${base}/api/klubo-billing/return?l=${p.locale}&session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/${p.locale}/app/account`,
    metadata: { klubo_tenant_id: p.tenantId },
  });
  if (!session.url) throw new Error("no checkout url");
  return session.url;
}

function methodLabel(pm: Stripe.PaymentMethod) {
  if (pm.card) return `${pm.card.brand.charAt(0).toUpperCase()}${pm.card.brand.slice(1)} •••• ${pm.card.last4}`;
  if (pm.sepa_debit) return `IBAN •••• ${pm.sepa_debit.last4 ?? ""}`.trim();
  return pm.type.slice(0, 60);
}

/** Au retour de Stripe : l'état est relu chez Stripe, et la session doit appartenir à ce média. Rejouable sans risque. */
export async function saveMethod(tenantId: string, sessionId: string): Promise<boolean> {
  const db = adminClient();
  const session = await stripe().checkout.sessions.retrieve(sessionId, { expand: ["setup_intent.payment_method"] });
  const setup = session.setup_intent as Stripe.SetupIntent | null;
  const pm = setup?.payment_method as Stripe.PaymentMethod | null | undefined;
  const customer = idOf(session.customer);
  if (session.mode !== "setup" || session.status !== "complete" || session.metadata?.klubo_tenant_id !== tenantId || setup?.status !== "succeeded" || !pm || typeof pm === "string" || !customer) return false;
  const row = check(await db.from("klubo_billing").select("customer_id").eq("tenant_id", tenantId).maybeSingle()) as { customer_id: string } | null;
  if (row?.customer_id !== customer) return false;

  // Une page de retour rechargée plus tard ne doit pas remettre une ancienne carte
  const c = await stripe().customers.retrieve(customer);
  if (c.deleted || session.created < Number(c.metadata.klubo_method_at ?? 0)) return false;
  const a = pm.billing_details.address;
  await stripe().customers.update(customer, {
    invoice_settings: { default_payment_method: pm.id },
    metadata: { klubo_method_at: String(session.created) },
    ...(a?.country && { address: { line1: a.line1 ?? "", line2: a.line2 ?? "", postal_code: a.postal_code ?? "", city: a.city ?? "", state: a.state ?? "", country: a.country } }),
  });
  check(await db.from("klubo_billing").update({ method_label: methodLabel(pm), updated_at: new Date().toISOString() } as never).eq("tenant_id", tenantId));

  // Factures restées impayées : nouvel essai tout de suite avec ce moyen de paiement
  const open = await stripe().invoices.list({ customer, status: "open", limit: 10 });
  for (const inv of open.data) {
    try {
      await stripe().invoices.pay(inv.id!, { payment_method: pm.id }, { idempotencyKey: `klubo-pay-${inv.id}-${setup.id}` });
    } catch {
      console.warn("klubo billing: open invoice still unpaid");
    }
  }
  return true;
}

type InvoiceRow = { id: string; tenant_id: string; month: string; lines: InvoiceLine[]; status: string; stripe_invoice_id: string | null };

async function saveStatus(db: Db, id: string, inv: Stripe.Invoice) {
  const status = inv.status === "paid" ? "paid" : inv.status === "void" ? "void" : inv.status === "draft" ? "draft" : "open";
  check(await db.from("klubo_invoices").update({ status, hosted_url: inv.hosted_invoice_url ?? null } as never).eq("id", id));
  return status;
}

async function describe(line: InvoiceLine, locale: Locale) {
  const t = await getTranslations({ locale });
  if (line.kind === "subs") return t("opt.lineSubs", { n: line.quantity });
  const name = t(`opt.n.${line.key}`);
  if (line.kind !== "prorata") return name;
  const month = new Date(`${line.month}T12:00:00Z`).toLocaleDateString(locale, { month: "long", timeZone: "UTC" });
  return t("opt.lineProrata", { name, month });
}

/** Envoie une facture préparée à Stripe, qui la prélève et réessaie en cas de refus. */
async function send(db: Db, row: InvoiceRow, customer: string): Promise<string> {
  // Une seule exécution à la fois ; une réservation abandonnée est reprise après une heure
  const stale = new Date(Date.now() - 3600e3).toISOString();
  const claimed = check(await db.from("klubo_invoices").update({ claimed_at: new Date().toISOString() } as never).eq("id", row.id).or(`claimed_at.is.null,claimed_at.lt.${stale}`).select("id")) as unknown[];
  if (!claimed.length) return "busy";

  if (row.stripe_invoice_id) {
    // Passage précédent interrompu : un brouillon est refait de zéro, une facture déjà émise est seulement relue
    const before = await stripe().invoices.retrieve(row.stripe_invoice_id);
    if (before.status !== "draft") return saveStatus(db, row.id, before);
    await stripe().invoices.del(row.stripe_invoice_id);
  }
  const c = await stripe().customers.retrieve(customer);
  if (c.deleted) throw new Error("customer deleted");
  const wanted = c.preferred_locales?.[0];
  const locale = isLocale(wanted) ? wanted : defaultLocale;
  const tax = process.env.KLUBO_TAX_RATE_ID;
  // Raison sociale (à défaut, le nom de marque) et numéros du média, imprimés sur sa facture
  const ids = check(await db.from("tenants").select("name, legal_name, siren, vat_number").eq("id", row.tenant_id).maybeSingle()) as { name: string; legal_name: string | null; siren: string | null; vat_number: string | null } | null;
  const buyer = ids?.legal_name ?? ids?.name;
  if (buyer && c.name !== buyer) await stripe().customers.update(customer, { name: buyer });
  const t = await getTranslations({ locale, namespace: "company" });
  const fields = [{ name: t("onInvoiceSiren"), value: ids?.siren }, { name: t("onInvoiceVat"), value: ids?.vat_number }].filter((x): x is { name: string; value: string } => !!x.value);
  const inv = await stripe().invoices.create({
    customer,
    currency: "eur",
    collection_method: "charge_automatically",
    auto_advance: false,
    pending_invoice_items_behavior: "exclude",
    metadata: { klubo_invoice_id: row.id, klubo_tenant_id: row.tenant_id, klubo_month: row.month },
    ...(tax && { default_tax_rates: [tax] }),
    ...(fields.length && { custom_fields: fields }),
  });
  check(await db.from("klubo_invoices").update({ stripe_invoice_id: inv.id } as never).eq("id", row.id));
  for (const line of row.lines) {
    await stripe().invoiceItems.create({ customer, invoice: inv.id, currency: "eur", amount: line.cents, description: await describe(line, locale) });
  }
  return saveStatus(db, row.id, await stripe().invoices.finalizeInvoice(inv.id!, { auto_advance: true }));
}

const CATCH_UP_DAYS = 10;

/**
 * Passage quotidien. Du 1er au 10 : prépare la facture du mois de chaque média, une seule fois (unicité en base).
 * Tous les jours : envoie ce qui attend encore et relit l'état des factures ouvertes.
 */
export async function runBilling(now = new Date()) {
  const stats = { prepared: 0, sent: 0, noMethod: 0, updated: 0, errors: 0 };
  if (!billingOpen()) return { ...stats, closed: true };
  const db = adminClient();
  const live = billingLive();
  const today = parisDay(now);
  const month = monthOf(today);

  if (Number(today.slice(8)) <= CATCH_UP_DAYS) {
    const [grid, catalog, tenants] = await Promise.all([
      db.rpc("current_pricing").maybeSingle().then(check),
      db.rpc("option_catalog").then(check) as Promise<unknown>,
      db.from("tenants").select("id, created_at").is("suspended_at", null).order("created_at").then(check) as Promise<unknown>,
    ]);
    if (!grid) throw new Error("current pricing unavailable");
    const pricing = toPricing(grid as never);
    for (const t of tenants as { id: string; created_at: string }[]) {
      if (parisDay(new Date(t.created_at)) >= month) continue; // premier mois : rien avant le 1er suivant
      try {
        const done = check(await db.from("klubo_invoices").select("id").eq("tenant_id", t.id).eq("month", month).maybeSingle());
        if (done) continue;
        const [subs, options, charges] = await Promise.all([
          db.from("subscribers").select("id", { count: "exact", head: true }).eq("tenant_id", t.id).eq("status", "active"),
          db.from("tenant_options").select("option_key, state, activated_on, ends_on").eq("tenant_id", t.id).then(check) as Promise<unknown>,
          db.from("klubo_charges").select("id, option_key, kind, month, amount_cents").eq("tenant_id", t.id).is("invoice_id", null).lt("month", month).then(check) as Promise<unknown>,
        ]);
        if (subs.error || subs.count === null) throw new Error("subscriber count unavailable");
        const lines = invoiceLines({
          month, active: subs.count, subsCents: Math.round(monthlyCost(subs.count, pricing) * 100),
          catalog: catalog as CatalogOption[], options: options as TenantOption[], charges: charges as Charge[],
        });
        if (!lines.length) continue;
        const id = check(await db.rpc("billing_prepare", {
          p_tenant: t.id, p_month: month, p_active: subs.count, p_lines: lines, p_total: totalCents(lines),
          p_charges: (charges as Charge[]).map((c) => c.id), p_livemode: live,
        } as never));
        if (id) stats.prepared++;
      } catch (e) {
        stats.errors++;
        console.error("klubo billing: prepare failed", t.id, e instanceof Error ? e.message : "unknown");
      }
    }
  }

  const rows = check(await db.from("klubo_invoices").select("id, tenant_id, month, lines, status, stripe_invoice_id").in("status", ["draft", "no_method", "open"]).eq("livemode", live).order("created_at")) as unknown as InvoiceRow[];
  for (const row of rows) {
    try {
      if (row.status === "open") {
        if ((await saveStatus(db, row.id, await stripe().invoices.retrieve(row.stripe_invoice_id!))) !== "open") stats.updated++;
        continue;
      }
      const b = check(await db.from("klubo_billing").select("customer_id, method_label, livemode").eq("tenant_id", row.tenant_id).maybeSingle()) as { customer_id: string; method_label: string | null; livemode: boolean } | null;
      if (!b?.method_label || b.livemode !== live) {
        if (row.status === "draft") check(await db.from("klubo_invoices").update({ status: "no_method" } as never).eq("id", row.id));
        stats.noMethod++;
        continue;
      }
      if ((await send(db, row, b.customer_id)) !== "busy") stats.sent++;
    } catch (e) {
      stats.errors++;
      console.error("klubo billing: send failed", row.id, e instanceof Error ? e.message : "unknown");
    }
  }
  return stats;
}
