import type { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale, type Locale } from "@/i18n/routing";
import { confirmSignup, pendingSignup } from "@/lib/newsletter";

// Lien de l'e-mail de confirmation de l'infolettre.
// GET n'enregistre rien : certains filtres de messagerie ouvrent les liens tout seuls. Il faut cliquer sur le bouton (POST).
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function page(locale: Locale, title: string, text: string, form?: { token: string; button: string }) {
  const body = form
    ? `<form method="post"><input type="hidden" name="t" value="${esc(form.token)}"><input type="hidden" name="l" value="${locale}"><button type="submit">${esc(form.button)}</button></form>`
    : "";
  const html = `<!DOCTYPE html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#111;background:#f6f6f7}main{max-width:480px;margin:12vh auto;padding:32px 28px;background:#fff;border-radius:12px;text-align:center}h1{font-size:22px;margin:0 0 12px}p{margin:0 0 20px}button{font:inherit;font-weight:600;padding:12px 22px;border:0;border-radius:999px;background:#111;color:#fff;cursor:pointer}</style>
</head><body><main><h1>${esc(title)}</h1><p>${esc(text)}</p>${body}</main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

const localeOf = (raw: unknown): Locale => (isLocale(raw) ? raw : defaultLocale);

export async function GET(req: NextRequest) {
  const locale = localeOf(req.nextUrl.searchParams.get("l"));
  const token = req.nextUrl.searchParams.get("t");
  const t = await getTranslations({ locale, namespace: "nlConfirm" });
  const pending = await pendingSignup(token);
  if (!pending) return page(locale, t("expiredTitle"), t("expired"));
  return page(locale, t("title"), t("lead", { brand: pending.brand }), { token: token!, button: t("button") });
}

export async function POST(req: NextRequest) {
  const fd = await req.formData().catch(() => null);
  const locale = localeOf(fd?.get("l"));
  const t = await getTranslations({ locale, namespace: "nlConfirm" });
  const done = await confirmSignup(fd?.get("t"));
  if (!done) return page(locale, t("expiredTitle"), t("expired"));
  return page(locale, t("doneTitle"), t("done", { brand: done.brand }));
}
