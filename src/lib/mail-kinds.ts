// E-mails montrés dans « Ma page » (partagé serveur / navigateur).
export const SAMPLE_KINDS = ["welcome", "failed", "reminder1", "reminder2", "reminder3", "cancelled", "ended", "offered", "donated", "donatedReceipt", "receiptCancelled"] as const;
export type SampleKind = (typeof SAMPLE_KINDS)[number];
export const isSampleKind = (v: unknown): v is SampleKind => (SAMPLE_KINDS as readonly unknown[]).includes(v);
export type MailPreview = { kind: SampleKind; subject: string; html: string };

// L'aperçu ne mène nulle part : ses liens perdent leur adresse, tout le reste est inchangé.
export const withoutLinks = (html: string) => html.replace(/<a href="[^"]*"/g, "<a");
