"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { localeNames, locales } from "@/i18n/routing";

export function LangSwitch() {
  const path = usePathname();
  const current = useLocale();
  const t = useTranslations("common");
  const rest = path.split("/").slice(2).join("/");
  return (
    <div className="lang" role="group" aria-label={t("language")}>
      {locales.map((l) => (
        <Link key={l} href={`/${l}${rest ? "/" + rest : ""}`} aria-current={l === current} hrefLang={l} prefetch={false}>
          {localeNames[l]}
        </Link>
      ))}
    </div>
  );
}
