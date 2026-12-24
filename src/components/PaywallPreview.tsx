"use client";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

const ISSUES = ["badUrl", "notFound", "refused", "timeout", "notPage", "tooBig", "noArticle", "tooMany"] as const;
type Issue = (typeof ISSUES)[number] | "generic";
type Shown = { title: string; url: string };
const WIDTH = { desktop: 1280, mobile: 390 } as const;
const HEIGHT = { desktop: 820, mobile: 700 } as const;

// Aperçu du paywall sur le site du média. Le cadre affiche /api/paywall/preview, qui répond par un message : la page montrée, ou le problème.
export type LiveSettings = { keep: number; layout: string; ask: boolean; t: Record<string, string> };

export function PaywallPreview({ live, children }: { live: LiveSettings; children?: React.ReactNode }) {
  const t = useTranslations("paywall.preview");
  const locale = useLocale();
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [site, setSite] = useState("");
  const [load, setLoad] = useState({ url: "", n: 0 });
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<Issue | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [device, setDevice] = useState<keyof typeof WIDTH>("desktop");
  const [room, setRoom] = useState(0);
  const [ready, setReady] = useState(0);

  // Chaque réglage changé est redessiné dans le cadre, sans relire le site.
  const sent = JSON.stringify(live);
  useEffect(() => {
    if (!ready) return;
    const later = setTimeout(() => frame.current?.contentWindow?.postMessage({ from: "klubo-app", ...JSON.parse(sent) }, "*"), 120);
    return () => clearTimeout(later);
  }, [sent, ready]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const o = new ResizeObserver(([e]) => setRoom(e.contentRect.width));
    o.observe(el);
    return () => o.disconnect();
  }, []);

  useEffect(() => {
    // En cas de problème, on revient à la page d'exemple : le paywall reste visible.
    const fail = (i: Issue) => {
      setBusy(false);
      setShown(null);
      setIssue(i);
      setLoad((l) => ({ url: "", n: l.n + 1 }));
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.data?.from !== "klubo-preview") return;
      if (e.data.ok) setReady((n) => n + 1);
      if (!load.url) return;
      if (e.data.ok) {
        setBusy(false);
        setShown({ title: String(e.data.title ?? ""), url: String(e.data.url ?? "") });
      } else fail(ISSUES.find((i) => i === e.data.issue) ?? "generic");
    };
    addEventListener("message", onMessage);
    const late = busy ? setTimeout(() => fail("timeout"), 25_000) : undefined;
    return () => {
      removeEventListener("message", onMessage);
      clearTimeout(late);
    };
  }, [load, busy]);

  const width = WIDTH[device];
  const scale = room ? Math.min(1, room / width) : 1;
  const query = new URLSearchParams({ lang: locale, ...(load.url && { url: load.url }) });

  return (
    <section className="box preview">
      <h2>{t("title")}</h2>
      <p className="hint">{t("lead")}</p>
      <form
        className="pv-form"
        onSubmit={(e) => {
          e.preventDefault();
          const url = site.trim();
          if (!url) return;
          setIssue(null);
          setShown(null);
          setBusy(true);
          setLoad((l) => ({ url, n: l.n + 1 }));
        }}
      >
        <label className="f">
          {t("label")}
          <input type="text" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} maxLength={1000} required placeholder={t("placeholder")} value={site} onChange={(e) => setSite(e.target.value)} />
        </label>
        <button className="btn" type="submit" disabled={busy}>{busy ? t("loading") : t("go")}</button>
      </form>
      <div role="status">
        {issue && <p className="msg err" style={{ margin: 0 }}>{t(`issue.${issue}`)}</p>}
        {shown && <p className="hint pv-shown">{t("shown", { title: shown.title || shown.url })}</p>}
      </div>
      {children}
      <div className="row between">
        <div className="chips" role="group" aria-label={t("device")}>
          {(["desktop", "mobile"] as const).map((d) => (
            <button key={d} type="button" className="chip pv-device" aria-pressed={device === d} onClick={() => setDevice(d)}>{t(d)}</button>
          ))}
        </div>
        {!load.url && <span className="tag">{t("example")}</span>}
      </div>
      <div ref={stage} className="pv-stage" aria-busy={busy} style={{ height: HEIGHT[device] * scale }}>
        <iframe
          key={load.n}
          ref={frame}
          title={t("frame")}
          src={`/api/paywall/preview?${query}`}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          style={{ width, height: HEIGHT[device], transform: `scale(${scale})`, marginLeft: Math.max(0, (room - width * scale) / 2) }}
        />
      </div>
      <p className="hint">{t("note")}</p>
    </section>
  );
}
