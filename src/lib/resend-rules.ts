import { createHmac, timingSafeEqual } from "node:crypto";

// Règles Resend, sans réseau : adresse d'expéditeur, signature du webhook, sens des événements.

/** Étiquette posée sur l'e-mail et rendue par le webhook : la ligne de subscriber_emails. */
export const MAIL_TAG = "klubo_mail";

/** « "Marque" <adresse> » : le nom vient du média, il ne doit pas pouvoir changer l'adresse. */
export function sender(name: string, address: string): string {
  const safe = name.replace(/[\p{Cc}"\\<>]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 70);
  return safe ? `"${safe}" <${address}>` : address;
}

const TOLERANCE = 300; // secondes
/** Signature Svix : HMAC-SHA256 de « id.horodatage.corps », clé en base64 après whsec_. L'en-tête peut en porter plusieurs. */
export function validSignature(h: { id: string | null; timestamp: string | null; signature: string | null }, raw: string, secret: string, now = Date.now()): boolean {
  const key = /^whsec_([A-Za-z0-9+/]+={0,2})$/.exec(secret.trim());
  const bytes = Buffer.from(key?.[1] ?? "", "base64");
  if (bytes.length < 16 || !h.id || !/^\d{1,12}$/.test(h.timestamp ?? "") || Math.abs(now / 1000 - Number(h.timestamp)) > TOLERANCE) return false;
  const want = createHmac("sha256", bytes).update(`${h.id}.${h.timestamp}.${raw}`).digest();
  return (h.signature ?? "").split(" ").some((s) => {
    const got = s.startsWith("v1,") ? Buffer.from(s.slice(3), "base64") : Buffer.alloc(0);
    return got.length === want.length && timingSafeEqual(got, want);
  });
}

// L'ouverture et les clics sont ignorés : la CNIL demande l'accord du lecteur pour les suivre.
const DELIVERY = new Map([
  ["email.delivered", "delivered"], ["email.delivery_delayed", "soft_bounced"], ["email.bounced", "bounced"],
  ["email.failed", "blocked"], ["email.suppressed", "blocked"], ["email.complained", "spam"],
]);
type Event = { type?: unknown; created_at?: unknown; data?: { tags?: unknown; bounce?: { type?: unknown } | null } | null } | null;

/** Ce que l'événement dit de la remise, ou null s'il n'y a rien à noter. */
export function deliveryOf(e: Event, now = Date.now()): { id: unknown; delivery: string; at: Date } | null {
  let delivery = typeof e?.type === "string" ? DELIVERY.get(e.type) : undefined;
  const id = (e?.data?.tags as Record<string, unknown> | null | undefined)?.[MAIL_TAG];
  if (!delivery || !id) return null; // autre événement, ou e-mail non suivi (code de connexion, invitation)
  if (delivery === "bounced" && /^(temporary|transient)$/i.test(String(e?.data?.bounce?.type))) delivery = "soft_bounced";
  const ts = Date.parse(String(e?.created_at));
  return { id, delivery, at: ts > 1.6e12 && ts < now + 864e5 ? new Date(ts) : new Date(now) };
}
