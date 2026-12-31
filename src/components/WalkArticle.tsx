"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";

/** L'article du site d'exemple, bloqué ou ouvert. Les boutons du paywall font avancer la visite (src/preview/frame.js). */
export function WalkArticle({ mode, offers, read }: { mode: "paywall" | "read"; offers: string; read: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const frame = useRef<HTMLIFrameElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.data?.from !== "klubo-preview") return;
      if (e.data.go === "offers") router.push(offers);
      else if (e.data.go === "read") router.push(read);
      else if (e.data.issue) setFailed(true);
    };
    addEventListener("message", onMessage);
    return () => removeEventListener("message", onMessage);
  }, [router, offers, read]);
  if (failed) return <p className="msg err walk-failed" role="alert">{t("common.genericError")}</p>;
  return (
    <iframe
      ref={frame}
      className="walk-frame"
      title={t(`walk.step.${mode === "read" ? "read" : "article"}`)}
      src={`/api/paywall/preview?${new URLSearchParams({ lang: locale, walk: mode })}`}
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
    />
  );
}
