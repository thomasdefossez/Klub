import "server-only";

// Emails transactionnels via Brevo (UE). BREVO_API_KEY (type Secret dans Vercel) + EMAIL_FROM (adresse validée dans Brevo).
// Sans ces variables, emailConfigured() renvoie false et les fonctions qui en dépendent s'affichent comme indisponibles.
// Diagnostic sans jamais exposer les valeurs : on ne renvoie que le nom du problème.
export type EmailIssue = "brevo_missing" | "brevo_smtp_key" | "brevo_format" | "from_missing" | "from_format";
const brevoKey = () => (process.env.BREVO_API_KEY ?? "").trim();
// Accepte « adresse@domaine.fr » ou « Nom <adresse@domaine.fr> » ; on garde l'adresse seule.
const fromAddress = () => {
  const raw = (process.env.EMAIL_FROM ?? "").trim();
  const m = raw.match(/<([^<>\s]+)>\s*$/);
  return (m ? m[1] : raw).trim();
};
export function emailIssues(): EmailIssue[] {
  const out: EmailIssue[] = [];
  const k = brevoKey();
  if (!k) out.push("brevo_missing");
  else if (k.startsWith("xsmtpsib-")) out.push("brevo_smtp_key");
  else if (!/^xkeysib-[A-Za-z0-9-]{20,}$/.test(k)) out.push("brevo_format");
  const f = fromAddress();
  if (!f) out.push("from_missing");
  else if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(f)) out.push("from_format");
  return out;
}
export const emailConfigured = () => emailIssues().length === 0;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function sendEmail(opts: { to: string; replyTo?: string; fromName: string; subject: string; text: string; html: string; /** ligne de subscriber_emails, renvoyée par Brevo avec la remise */ id?: string }) {
  if (!emailConfigured()) throw new Error("email not configured");
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": brevoKey(), "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      // Le nom affiché est celui de la marque (marque blanche) ; l'adresse technique reste celle validée chez Brevo.
      sender: { name: opts.fromName.slice(0, 70), email: fromAddress() },
      to: [{ email: opts.to }],
      ...(opts.replyTo ? { replyTo: { email: opts.replyTo } } : {}),
      ...(opts.id ? { headers: { "X-Mailin-custom": opts.id } } : {}),
      subject: opts.subject,
      textContent: opts.text,
      htmlContent: opts.html,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    // Brevo répond 401 pour une clé refusée comme pour une adresse IP bloquée : on note seulement lequel des deux
    const why = res.status === 401 ? (/\bip\b/i.test(await res.text().catch(() => "")) ? " ip_blocked" : " key_refused") : "";
    throw new Error(`brevo ${res.status}${why}`);
  }
}

export function codeEmailHtml(brand: string, intro: string, code: string, outro: string, color: string) {
  return `<!doctype html><html><body style="margin:0;background:#f6f6f6;font-family:Arial,sans-serif;color:#111">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" style="max-width:480px;background:#fff;border-radius:12px;padding:28px">
<tr><td style="font-size:18px;font-weight:bold;padding-bottom:12px">${esc(brand)}</td></tr>
<tr><td style="font-size:15px;line-height:1.5;padding-bottom:18px">${esc(intro)}</td></tr>
<tr><td style="font-size:34px;letter-spacing:8px;font-weight:bold;color:${/^#[0-9a-f]{6}$/i.test(color) ? color : "#111"};padding-bottom:18px">${esc(code)}</td></tr>
<tr><td style="font-size:13px;color:#555;line-height:1.5">${esc(outro)}</td></tr>
</table></td></tr></table></body></html>`;
}

// Gabarit commun des e-mails aux abonnés : nom ou logo de la marque, titre, paragraphes, bouton facultatif.
export function brandEmailHtml(o: { brand: string; logo: string | null; color: string; title: string; paragraphs: string[]; cta?: { label: string; url: string }; footer: string }) {
  const color = /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : "#111111";
  const ink = (() => {
    const n = parseInt(color.slice(1), 16);
    const l = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
    return l > 160 ? "#111111" : "#FFFFFF";
  })();
  const head = o.logo
    ? `<img src="${esc(o.logo)}" alt="${esc(o.brand)}" style="max-height:48px;max-width:200px">`
    : `<span style="font-size:20px;font-weight:bold">${esc(o.brand)}</span>`;
  const btn = o.cta && /^https:\/\//.test(o.cta.url)
    ? `<tr><td style="padding:8px 0 22px"><a href="${esc(o.cta.url)}" style="display:inline-block;background:${color};color:${ink};text-decoration:none;font-weight:bold;padding:13px 22px;border-radius:8px">${esc(o.cta.label)}</a></td></tr>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Arial,sans-serif;color:#111">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:12px;overflow:hidden">
<tr><td style="height:6px;background:${color}"></td></tr>
<tr><td style="padding:28px 28px 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="padding-bottom:18px">${head}</td></tr>
<tr><td style="font-size:22px;font-weight:bold;padding-bottom:12px">${esc(o.title)}</td></tr>
${o.paragraphs.map((p) => `<tr><td style="font-size:15px;line-height:1.55;padding-bottom:14px">${esc(p)}</td></tr>`).join("")}
${btn}
</table></td></tr>
<tr><td style="padding:16px 28px 24px;font-size:12px;color:#777;border-top:1px solid #eee">${esc(o.footer)}</td></tr>
</table></td></tr></table></body></html>`;
}
