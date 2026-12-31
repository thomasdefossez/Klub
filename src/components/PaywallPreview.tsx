"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

const ISSUES = ["badUrl", "notFound", "refused", "timeout", "notPage", "tooBig", "noArticle", "tooMany"] as const;
type Issue = (typeof ISSUES)[number] | "generic";
type Shown = { title: string; url: string };
const WIDTH = { desktop: 1280, mobile: 390 } as const;
const HEIGHT = { desktop: 820, mobile: 700 } as const;
type Device = keyof typeof WIDTH;

export type LiveSettings = { keep: number; layout: string; ask: boolean; t: Record<string, string> };

function Devices({ value, onChange }: { value: Device; onChange: (d: Device) => void }) {
  const t = useTranslations("paywall.preview");
  return (
    <div className="chips" role="group" aria-label={t("device")}>
      {(["desktop", "mobile"] as const).map((d) => (
        <button key={d} type="button" className="chip pv-device" aria-pressed={value === d} onClick={() => onChange(d)}>{t(d)}</button>
      ))}
    </div>
  );
}

type FrameProps = { url?: string; live: LiveSettings; device: Device; busy?: boolean; fill?: boolean; onTell?: (data: Record<string, unknown>) => void };

// Le cadre affiche /api/paywall/preview à la taille d'un écran, réduit à la place disponible. « fill » : il prend toute la hauteur de son parent.
function Frame({ url, live, device, busy = false, fill = false, onTell }: FrameProps) {
  const t = useTranslations("paywall.preview");
  const locale = useLocale();
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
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
    const o = new ResizeObserver(([e]) => setRoom({ w: e.contentRect.width, h: e.contentRect.height }));
    o.observe(el);
    return () => o.disconnect();
  }, []);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.data?.from !== "klubo-preview") return;
      if (e.data.ok) setReady((n) => n + 1);
      onTell?.(e.data);
    };
    addEventListener("message", onMessage);
    return () => removeEventListener("message", onMessage);
  }, [onTell]);

  const width = WIDTH[device];
  const scale = room.w ? Math.min(1, room.w / width) : 1;
  const height = fill ? room.h / scale : HEIGHT[device];
  const query = new URLSearchParams({ lang: locale, ...(url && { url }) });

  return (
    <div ref={stage} className="pv-stage" aria-busy={busy} style={fill ? undefined : { height: height * scale }}>
      <iframe
        ref={frame}
        title={t("frame")}
        src={`/api/paywall/preview?${query}`}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        style={{ width, height, transform: `scale(${scale})`, marginLeft: Math.max(0, (room.w - width * scale) / 2) }}
      />
    </div>
  );
}

// Le paywall en grand, sur un site de presse inventé qui porte le nom du média.
function Example({ live, children }: { live: LiveSettings; children?: React.ReactNode }) {
  const t = useTranslations("paywall.preview");
  const tw = useTranslations("pw");
  const win = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [device, setDevice] = useState<Device>("desktop");
  return (
    <>
      <button
        type="button"
        className="chip"
        onClick={() => {
          setDevice(innerWidth < 700 ? "mobile" : "desktop");
          setOpen(true);
          win.current?.showModal();
        }}
      >
        {t("try")}
      </button>
      <dialog ref={win} className="pv-dialog" aria-labelledby="pv-example" onClose={() => setOpen(false)}>
        {open && (
          <div className="pv-window">
            <div className="row between pv-head">
              <h2 id="pv-example">{t("tryTitle")}</h2>
              <button type="button" className="chip" onClick={() => win.current?.close()}>{tw("close")}</button>
            </div>
            <div className="row pv-bar">
              <Devices value={device} onChange={setDevice} />
              {children}
            </div>
            <Frame live={live} device={device} fill />
            <p className="hint">{t("tryNote")}</p>
          </div>
        )}
      </dialog>
    </>
  );
}

// Aperçu du paywall sur le site du média. Le cadre répond par un message : la page montrée, ou le problème.
export function PaywallPreview({ live, children }: { live: LiveSettings; children?: React.ReactNode }) {
  const t = useTranslations("paywall.preview");
  const [site, setSite] = useState("");
  const [load, setLoad] = useState({ url: "", n: 0 });
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<Issue | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [device, setDevice] = useState<Device>("desktop");

  // En cas de problème, on revient au site d'exemple : le paywall reste visible.
  const fail = useCallback((i: Issue) => {
    setBusy(false);
    setShown(null);
    setIssue(i);
    setLoad((l) => ({ url: "", n: l.n + 1 }));
  }, []);
  const { url } = load;
  const onTell = useCallback((d: Record<string, unknown>) => {
    if (!url) return;
    if (d.ok) {
      setBusy(false);
      setShown({ title: String(d.title ?? ""), url: String(d.url ?? "") });
    } else fail(ISSUES.find((i) => i === d.issue) ?? "generic");
  }, [url, fail]);
  useEffect(() => {
    if (!busy) return;
    const late = setTimeout(() => fail("timeout"), 25_000);
    return () => clearTimeout(late);
  }, [load, busy, fail]);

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
        <Example live={live}>{children}</Example>
      </form>
      <div role="status">
        {issue && <p className="msg err" style={{ margin: 0 }}>{t(`issue.${issue}`)}</p>}
        {shown && <p className="hint pv-shown">{t("shown", { title: shown.title || shown.url })}</p>}
      </div>
      {children}
      <div className="row between">
        <Devices value={device} onChange={setDevice} />
        {!load.url && <span className="tag">{t("example")}</span>}
      </div>
      <Frame key={load.n} url={load.url} live={live} device={device} busy={busy} onTell={onTell} />
      {load.url && <p className="hint">{t("note")}</p>}
    </section>
  );
}
