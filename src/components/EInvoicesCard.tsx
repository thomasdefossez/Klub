import { randomUUID } from "node:crypto";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { FollowButton, InvoiceForm } from "@/components/EInvoiceForms";
import type { Locale } from "@/i18n/routing";
import { splitAddress, type InvoiceStatus } from "@/lib/einvoice-rules";
import { parisDay } from "@/lib/options-rules";
import { createClient } from "@/lib/supabase/server";

type Row = { id: string; number: string; sandbox: boolean; total_cents: number; issued_on: string; due_on: string; status: InvoiceStatus };
const COLOR: Partial<Record<InvoiceStatus, string>> = { accepted: "active", paid: "paid", refused: "failed", rejected: "failed", disputed: "failed", sending: "pending" };
const PAYABLE: InvoiceStatus[] = ["sent", "received", "accepted", "disputed"];
const plusDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86400e3).toISOString().slice(0, 10);

/** Fiche abonné : factures électroniques envoyées à son payeur professionnel. Seulement si le média a relié son compte Super PDP. */
export async function EInvoicesCard({ subscriberId, tenantId, tenantName, payerId, org, locale }: {
  subscriberId: string; tenantId: string; tenantName: string; payerId: string | null; org: { name: string; siren: string | null } | null; locale: Locale;
}) {
  if (!payerId && !org) return null; // un particulier : pas de facture électronique
  const supabase = await createClient();
  const { data: c } = await supabase.from("superpdp_connections").select("sandbox, broken").eq("tenant_id", tenantId).maybeSingle();
  if (!c) return null;
  const [t, f, { data: rows }, { data: tenant }, { data: payer }, { data: post }] = await Promise.all([
    getTranslations({ locale, namespace: "einv" }), getFormatter({ locale }),
    supabase.from("einvoices").select("id, number, sandbox, total_cents, issued_on, due_on, status").eq("tenant_id", tenantId).eq("subscriber_id", subscriberId).order("created_at", { ascending: false }).limit(24),
    supabase.from("tenants").select("vat_bps, einvoice_iban").eq("id", tenantId).maybeSingle(),
    payerId ? supabase.from("payers").select("name, address, siren").eq("id", payerId).maybeSingle() : Promise.resolve({ data: null }),
    payerId ? Promise.resolve({ data: null }) : supabase.from("subscriber_addresses").select("line1, postcode, city").eq("subscriber_id", subscriberId).maybeSingle(),
  ]);
  const day = (d: string) => f.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
  const vat = tenant?.vat_bps as number | null | undefined;
  const iban = (tenant?.einvoice_iban as string | null | undefined) ?? null;
  const siren = (payerId ? payer?.siren : org?.siren) ?? "";
  const place = payerId ? splitAddress(payer?.address ?? "") : { line1: post?.line1 ?? "", postcode: post?.postcode ?? "", city: post?.city ?? "" };
  const list = (rows ?? []) as Row[];
  return (
    <section className="box" id="einvoices">
      <div className="row between"><h2>{t("invoices")}</h2>{c.sandbox && <span className="tag pending">{t("sandbox")}</span>}</div>
      {list.map((r) => (
        <div key={r.id} className="row between li">
          <span><b>{r.number}</b><br /><span className="s">{day(r.issued_on)} · {t("dueOn", { date: day(r.due_on) })}</span></span>
          <span>{f.number(r.total_cents / 100, { style: "currency", currency: "EUR" })}</span>
          <span className={`tag ${COLOR[r.status] ?? ""}`}>{t(`status.${r.status}`)}</span>
          {r.status !== "sending" && r.sandbox === c.sandbox && !c.broken && <span className="row">
            <a className="ghost" href={`/api/superpdp/invoices/${r.id}`}>PDF</a>
            {PAYABLE.includes(r.status) && <FollowButton invoice={r.id} label={t("markPaid")} />}
          </span>}
        </div>
      ))}
      {list.some((r) => r.status === "sending") && <p className="msg" role="status" style={{ margin: 0 }}>{t("err.uncertain")}</p>}
      {!list.length && <p className="note">{t("none")}</p>}
      {c.broken ? <p className="msg err" style={{ margin: 0 }}>{t("err.link")} <Link href={`/${locale}/app/account#einvoicing`}>{t("goAccount")}</Link></p>
        : vat === null || vat === undefined ? <p className="msg err" style={{ margin: 0 }}>{t("err.vat")} <Link href={`/${locale}/app/offers`}>{t("goOffers")}</Link></p>
        : !iban ? <p className="msg err" style={{ margin: 0 }}>{t("err.noIban")} <Link href={`/${locale}/app/account#einvoicing`}>{t("goAccount")}</Link></p>
        : <>
          {list.length > 0 && <FollowButton label={t("refresh")} />}
          <details open={!list.length}>
            <summary>{t("new")}</summary>
            <div style={{ marginTop: 14 }}>
              <InvoiceForm key={list[0]?.id ?? "first"} id={randomUUID()} subscriber={subscriberId} sandbox={c.sandbox} iban={iban} rate={vat ? f.number(vat / 10000, { style: "percent", maximumFractionDigits: 1 }) : "none"} initial={{
                name: (payerId ? payer?.name : org?.name) ?? "", siren, address: c.sandbox ? "" : siren.slice(0, 9), ...place,
                label: t("defaultLabel", { name: tenantName }), from: "", to: "", amount: "", due: plusDays(parisDay(), 30),
              }} />
            </div>
          </details>
        </>}
    </section>
  );
}
