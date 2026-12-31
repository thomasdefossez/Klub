import type { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { defaultLocale, isLocale, type Locale } from "@/i18n/routing";
import { readStopToken, setAdviceEmail } from "@/lib/advice";
import { plainPage } from "@/lib/plain-page";

// Lien « Ne plus recevoir » du conseil du lundi, sans connexion.
// GET ne change rien : certains filtres de messagerie ouvrent les liens tout seuls. Il faut cliquer sur le bouton (POST).
const localeOf = (raw: unknown): Locale => (isLocale(raw) ? raw : defaultLocale);

export async function GET(req: NextRequest) {
  const locale = localeOf(req.nextUrl.searchParams.get("l"));
  const token = req.nextUrl.searchParams.get("t");
  const t = await getTranslations({ locale, namespace: "advice.off" });
  if (!readStopToken(token)) return plainPage(locale, t("badTitle"), t("bad"));
  return plainPage(locale, t("title"), t("lead"), { token: token!, button: t("button") });
}

export async function POST(req: NextRequest) {
  const fd = await req.formData().catch(() => null);
  const locale = localeOf(fd?.get("l"));
  const t = await getTranslations({ locale, namespace: "advice.off" });
  const who = readStopToken(fd?.get("t"));
  if (!who || !(await setAdviceEmail(who.tenantId, who.userId, false))) return plainPage(locale, t("badTitle"), t("bad"));
  return plainPage(locale, t("doneTitle"), t("done"));
}
