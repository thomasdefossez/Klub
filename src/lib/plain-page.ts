import type { Locale } from "@/i18n/routing";

// Page minimale ouverte depuis un lien d'e-mail, sans connexion : un titre, une phrase et, au besoin, un bouton qui confirme (POST).
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function plainPage(locale: Locale, title: string, text: string, form?: { token: string; button: string }) {
  const body = form
    ? `<form method="post"><input type="hidden" name="t" value="${esc(form.token)}"><input type="hidden" name="l" value="${locale}"><button type="submit">${esc(form.button)}</button></form>`
    : "";
  const html = `<!DOCTYPE html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#111;background:#f6f6f7}main{max-width:480px;margin:12vh auto;padding:32px 28px;background:#fff;border-radius:12px;text-align:center}h1{font-size:22px;margin:0 0 12px}p{margin:0 0 20px}button{font:inherit;font-weight:600;padding:12px 22px;border:0;border-radius:999px;background:#111;color:#fff;cursor:pointer}</style>
</head><body><main><h1>${esc(title)}</h1><p>${esc(text)}</p>${body}</main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
