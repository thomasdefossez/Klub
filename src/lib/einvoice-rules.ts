// Facture électronique d'un média à un payeur professionnel : calculs et contenu, sans appel extérieur.
// Structure « en16931 » de l'API Super PDP, qui la convertit en Factur-X (PDF lisible + données).
import type { VatBps } from "./vat-rules.ts";

export type Party = { name: string; siren: string; line1: string; postcode: string; city: string };
export type InvoiceDraft = {
  number: string; issuedOn: string; dueOn: string;
  seller: Party & { vat: string };
  /** `address` : adresse de facturation électronique, le SIREN dans la plupart des cas. `siren` : SIREN ou SIRET. */
  buyer: Party & { vat: string; address: string };
  label: string; netCents: number; vat: VatBps; iban: string; from?: string; to?: string;
};
export type InvoiceStatus = "sending" | "sent" | "received" | "accepted" | "disputed" | "refused" | "rejected" | "paid";

const dec = (cents: number) => (cents / 100).toFixed(2);
export const vatCents = (netCents: number, bps: number) => Math.round((netCents * bps) / 10000);

/** « 1 200,50 » -> 120050. Nul si ce n'est pas un montant entre 1 centime et 1 million d'euros. */
export function parseAmount(raw: string): number | null {
  const s = raw.replace(/[\s\u00a0\u202f€]/g, "").replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return cents > 0 && cents <= 100_000_000 ? cents : null;
}

/** Préfixe des numéros de facture : 2 à 8 lettres ou chiffres, une lettre d'abord. TEST est réservé au bac à sable. */
export function parsePrefix(raw: string): string | null {
  const v = raw.trim().toUpperCase();
  return /^[A-Z][A-Z0-9]{1,7}$/.test(v) && v !== "TEST" ? v : null;
}

export function parseIban(raw: string): string | null {
  const s = raw.replace(/[\s\u00a0]/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return null;
  const digits = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  return [...digits].reduce((r, d) => (r * 10 + Number(d)) % 97, 0) === 1 ? s : null;
}

/** SIREN, ou SIREN suivi d'un suffixe. Le préfixe 0225 affiché par l'annuaire est accepté. */
export function parseEAddress(raw: string): string | null {
  const s = raw.replace(/[\s\u00a0]/g, "").replace(/^0225:/, "");
  return /^\d{9}(_[A-Za-z0-9_]{1,100})?$/.test(s) ? s : null;
}

/** Vraie date AAAA-MM-JJ */
export const isDay = (s: string) => /^20\d\d-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

/** Numéro de TVA français déduit du SIREN */
export const frenchVat = (siren: string) => `FR${String((12 + 3 * (Number(siren) % 97)) % 97).padStart(2, "0")}${siren}`;

/** Adresse en texte libre -> champs. La ligne « 75001 Paris » donne le code postal et la ville. */
export function splitAddress(text: string): { line1: string; postcode: string; city: string } {
  const lines = text.split(/\n|,/).map((l) => l.trim()).filter(Boolean);
  const at = lines.findIndex((l) => /^\d{5}\s+\D/.test(l));
  if (at < 0) return { line1: lines.join(", "), postcode: "", city: "" };
  return { line1: lines.slice(0, at).join(", "), postcode: lines[at]!.slice(0, 5), city: lines[at]!.slice(5).trim() };
}

const party = (p: Party, address: string) => ({
  name: p.name,
  electronic_address: { scheme: "0225", value: address },
  legal_registration_identifier: { scheme: "0002", value: p.siren.slice(0, 9) },
  ...(p.siren.length === 14 && { identifiers: [{ scheme: "0009", value: p.siren }] }),
  postal_address: { address_line1: p.line1, post_code: p.postcode, city: p.city, country_code: "FR" },
});

export function buildInvoice(d: InvoiceDraft, sellerAddress: string) {
  const net = dec(d.netCents);
  const tax = vatCents(d.netCents, d.vat);
  const total = dec(d.netCents + tax);
  const category = d.vat ? "S" : "E"; // sans TVA : franchise en base
  const rate = (d.vat / 100).toFixed(2);
  return {
    number: d.number,
    issue_date: d.issuedOn,
    payment_due_date: d.dueOn,
    type_code: 380,
    currency_code: "EUR",
    process_control: { specification_identifier: "urn:cen.eu:en16931:2017", business_process_type: "S1" }, // facture de services
    seller: { ...party(d.seller, sellerAddress), ...(d.vat ? { vat_identifier: d.seller.vat } : { tax_registration_identifier: d.seller.siren }) },
    buyer: { ...party(d.buyer, d.buyer.address), ...(d.buyer.vat && { vat_identifier: d.buyer.vat }) },
    delivery_information: { delivery_date: d.from ?? d.issuedOn },
    ...(d.from && d.to && { invoicing_period: { start_date: d.from, end_date: d.to } }),
    payment_instructions: { payment_means_type_code: "30", remittance_information: d.number, credit_transfers: [{ payment_account_identifier: { scheme: "", value: d.iban } }] },
    // Mentions obligatoires entre professionnels (art. L441-9 et L441-10 du code de commerce)
    notes: [
      { subject_code: "PMT", note: "Indemnité forfaitaire pour frais de recouvrement en cas de retard de paiement : 40 €." },
      { subject_code: "PMD", note: "Pénalités de retard : trois fois le taux d’intérêt légal." },
      { subject_code: "AAB", note: "Pas d’escompte pour paiement anticipé." },
    ],
    lines: [{
      identifier: "1", invoiced_quantity: "1", invoiced_quantity_code: "C62", net_amount: net,
      item_information: { name: d.label }, price_details: { item_net_price: net },
      vat_information: { invoiced_item_vat_category_code: category, invoiced_item_vat_rate: rate },
    }],
    vat_break_down: [{
      vat_category_code: category, vat_category_rate: rate, vat_category_taxable_amount: net, vat_category_tax_amount: dec(tax),
      ...(!d.vat && { vat_exemption_reason_code: "VATEX-FR-FRANCHISE", vat_exemption_reason: "TVA non applicable, art. 293 B du CGI" }),
    }],
    totals: { sum_invoice_lines_amount: net, total_without_vat: net, total_vat_amount: { value: dec(tax), currency_code: "EUR" }, total_with_vat: total, amount_due_for_payment: total },
  };
}

const BY_CODE: Record<string, InvoiceStatus> = {
  "api:acknowledged": "received", "api:accepted": "received", "fr:202": "received", "fr:203": "received", "fr:204": "received",
  "fr:205": "accepted", "fr:206": "accepted", "fr:207": "disputed", "fr:208": "disputed",
  "fr:210": "refused", "fr:213": "rejected", "fr:501": "rejected", "api:invalid": "rejected", "api:rejected": "rejected",
  "fr:212": "paid",
};
/** État après un événement. Un accusé technique arrivé en retard ne remplace pas une réponse du client. */
export function nextStatus(current: InvoiceStatus, code: string): InvoiceStatus {
  const next = BY_CODE[code];
  if (!next || current === "paid") return current;
  return next === "received" && current !== "sent" ? current : next;
}
