import type { ReaderInvoice, ReaderSub } from "@/lib/reader-account";

// Ce que l'assistant IA a le droit de savoir et de proposer, calculé par le serveur à chaque question.
// Règle de sécurité : l'IA ne fait rien elle-même. Elle choisit au plus un bouton dans cette liste, et ce bouton mène
// aux actions existantes de l'espace abonné, qui revérifient tout. Ni nom, ni email, ni numéro de carte ne lui sont envoyés.

export type AssistantAction =
  | { kind: "card" | "keep" | "resume" | "cancel"; sub: string }
  | { kind: "switch"; sub: string; to: "month" | "year" }
  | { kind: "invoice"; url: string; paid: boolean; date: number }
  | { kind: "subscribe" | "contact" };

export type FactsInput = {
  subs: ReaderSub[];
  invoices: ReaderInvoice[];
  offers: Map<string, { kind: "month" | "year"; price_cents: number } | null>;
  manualStatus: string;
  canContact: boolean;
  now: Date;
};

const day = (s: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", dateStyle: "short" }).format(new Date(s * 1000));
const money = (cents: number, currency: string) => `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`;
const MAX_INVOICES = 12;

const STATE: Record<ReaderSub["state"], string> = {
  active: "active, renews automatically",
  ending: "cancelled by the reader, access kept until access_until, no further payment",
  late: "last payment failed; the reader must change the card or pay the open invoice",
  paused: "paused",
  ended: "ended",
};

const PAYPAL_LATE = "last payment failed; PayPal tries again within a few days; the reader must check the payment method in their PayPal account";
const STANCER_LATE = "last payment failed; a new try happens within a few days; the reader can pay now with a card, using the button";
const PAUSED = "paused at the reader's request: no access and no payment until next_payment_on, when it restarts by itself; the reader can restart now with the button on this page, which charges a new period today";
const PAUSE_AHEAD = "active; at the reader's request, a pause without access or payment starts on pause_starts_on, then it restarts by itself on next_payment_on; the button on this page drops the pause";
const PAYPAL_CUT = "PayPal gave up after several failed payments, access is stopped; the reader can pay the balance with the button shown on this page";

export function assistantFacts(i: FactsInput): { facts: string; actions: Map<string, AssistantAction> } {
  const actions = new Map<string, AssistantAction>();
  const add = (id: string, a: AssistantAction) => {
    actions.set(id, a);
    return id;
  };
  const subscriptions = i.subs.map((s, k) => {
    const n = k + 1;
    const offer = i.offers.get(s.id) ?? null;
    const live = s.state !== "ended";
    const running = live && s.state !== "ending";
    const buttons: { id: string; does: string }[] = [];
    const button = (id: string, does: string, a: AssistantAction) => buttons.push({ id: add(id, a), does });
    const paypal = s.provider === "paypal";
    if (running && !paypal) button(`card_${n}`, s.provider === "stancer" && s.state === "late" ? "pay the overdue amount with a card, kept for the next payments" : "change the card", { kind: "card", sub: s.id });
    if (running && offer) button(`switch_${n}`, `switch to ${offer.kind === "year" ? "yearly" : "monthly"} at ${money(offer.price_cents, "eur")}`, { kind: "switch", sub: s.id, to: offer.kind });
    if (running && !paypal && s.plannedCents !== null) button(`keep_${n}`, "keep the current plan: drops the planned change, as soon as it is clicked", { kind: "keep", sub: s.id });
    if (live && s.resumable) button(`resume_${n}`, "undo the cancellation, as soon as it is clicked", { kind: "resume", sub: s.id });
    if (running) button(`cancel_${n}`, s.unpaid ? "cancel, effective immediately" : "cancel at the end of the period already paid", { kind: "cancel", sub: s.id });
    // Paiement en retard ou pause : la date de fin de période ne veut rien dire pour le lecteur
    const dated = s.until && (s.state === "active" || s.state === "ending" || s.state === "ended") ? { [s.state === "active" ? "next_payment_on" : s.state === "ended" ? "ended_on" : "access_until"]: day(s.until) } : {};
    return {
      number: n,
      state: s.pause ? (s.unpaid ? PAUSED : PAUSE_AHEAD) : paypal && s.state === "late" ? (s.settle ? PAYPAL_CUT : PAYPAL_LATE) : s.provider === "stancer" && s.state === "late" ? STANCER_LATE : STATE[s.state],
      paid_with: paypal ? "PayPal; the payment method is changed on the PayPal website, not here; a cancellation cannot be undone" : undefined,
      plan: s.interval === "month" ? "monthly" : s.interval === "year" ? "yearly" : s.interval === "quarter" ? "quarterly" : "other",
      price: s.amountCents === null ? null : money(s.amountCents, s.currency),
      ...(s.pause ? { pause_starts_on: day(s.pause.from), next_payment_on: day(s.pause.until) } : dated),
      card_expires: s.card ? `${String(s.card.month).padStart(2, "0")}/${s.card.year}` : null,
      [`planned_switch_to_${{ month: "monthly", quarter: "quarterly", year: "yearly" }[s.plannedTo ?? "month"]}_at`]: s.plannedCents === null ? undefined : money(s.plannedCents, s.currency),
      yearly_switch_waiting_for_payment: s.awaiting || undefined,
      buttons,
    };
  });
  const invoices = i.invoices.slice(0, MAX_INVOICES).map((v, k) => {
    const url = v.paid ? v.pdf : v.payUrl;
    return { date: day(v.date), amount: money(v.amountCents, v.currency), status: v.paid ? "paid" : "to pay", button: url ? add(`invoice_${k + 1}`, { kind: "invoice", url, paid: v.paid, date: v.date }) : null };
  });
  const ended = i.subs.length > 0 && i.subs.every((s) => s.state === "ended");
  const facts = {
    today: day(i.now.getTime() / 1000),
    ...(i.subs.length ? { subscriptions } : { subscription_managed_outside_this_page: i.manualStatus }),
    invoices,
    older_invoices_listed_on_the_page: i.invoices.length > MAX_INVOICES || undefined,
    subscribe_again_button: ended ? add("subscribe", { kind: "subscribe" }) : undefined,
    contact_team_button: i.canContact ? add("contact", { kind: "contact" }) : undefined,
  };
  return { facts: JSON.stringify(facts, null, 1), actions };
}

/** Bouton choisi par l'IA : accepté seulement s'il figure dans la liste calculée pour ce lecteur. */
export const pickAction = (actions: Map<string, AssistantAction>, id: unknown): AssistantAction | null =>
  typeof id === "string" ? (actions.get(id.trim()) ?? null) : null;

/** Réponse affichée en texte brut : sans mise en forme ni caractères de contrôle, longueur bornée. */
export const cleanAnswer = (s: string) =>
  s.replace(/\*\*|__|`/g, "").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 1500);
