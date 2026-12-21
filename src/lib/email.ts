import "server-only";

// Emails transactionnels via Brevo (UE). BREVO_API_KEY (type Secret dans Vercel) + EMAIL_FROM (adresse validée dans Brevo).
// Sans ces variables, emailConfigured() renvoie false et les fonctions qui en dépendent s'affichent comme indisponibles.
export const emailConfigured = () =>
  /^xkeysib-[A-Za-z0-9-]{20,}$/.test(process.env.BREVO_API_KEY ?? "") && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(process.env.EMAIL_FROM ?? "");

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function sendEmail(opts: { to: string; fromName: string; subject: string; text: string; html: string }) {
  if (!emailConfigured()) throw new Error("email not configured");
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": process.env.BREVO_API_KEY!, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      // Le nom affiché est celui de la marque (marque blanche) ; l'adresse technique reste celle validée chez Brevo.
      sender: { name: opts.fromName.slice(0, 70), email: process.env.EMAIL_FROM },
      to: [{ email: opts.to }],
      subject: opts.subject,
      textContent: opts.text,
      htmlContent: opts.html,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`brevo ${res.status}`);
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
