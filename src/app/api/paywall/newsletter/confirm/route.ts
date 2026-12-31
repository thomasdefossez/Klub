import type { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale, type Locale } from "@/i18n/routing";
import { confirmSignup, pendingSignup } from "@/lib/newsletter";
import { plainPage } from "@/lib/plain-page";

// Lien de l'e-mail de confirmation de l'infolettre.
// GET n'enregistre rien : certains filtres de messagerie ouvrent les liens tout seuls. Il faut cliquer sur le bouton (POST).
const localeOf = (raw: unknown): Locale => (isLocale(raw) ? raw : defaultLocale);

export async function GET(req: NextRequest) {
  const locale = localeOf(req.nextUrl.searchParams.get("l"));
  const token = req.nextUrl.searchParams.get("t");
  const t = await getTranslations({ locale, namespace: "nlConfirm" });
  const pending = await pendingSignup(token);
  if (!pending) return plainPage(locale, t("expiredTitle"), t("expired"));
  return plainPage(locale, t("title"), t("lead", { brand: pending.brand }), { token: token!, button: t("button") });
}

export async function POST(req: NextRequest) {
  const fd = await req.formData().catch(() => null);
  const locale = localeOf(fd?.get("l"));
  const t = await getTranslations({ locale, namespace: "nlConfirm" });
  const done = await confirmSignup(fd?.get("t"));
  if (!done) return plainPage(locale, t("expiredTitle"), t("expired"));
  return plainPage(locale, t("doneTitle"), t("done", { brand: done.brand }));
}
