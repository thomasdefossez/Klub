"use client";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

const SIZE = { desktop: { w: 1280, h: 820 }, mobile: { w: 390, h: 700 } } as const;
type Device = keyof typeof SIZE;

// L'article du prospect avec son paywall, à la taille d'un ordinateur ou d'un téléphone. `version` change quand la démo est modifiée.
export function DemoFrame({ id, lang, failed, version = "" }: { id: string; lang: string; failed: string; version?: string }) {
  const t = useTranslations("paywall.preview");
  const td = useTranslations("demo");
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [room, setRoom] = useState(0);
  const [picked, setPicked] = useState<Device | null>(null);
  const src = `/api/demo/${id}?${new URLSearchParams({ lang, ...(version && { v: version }) })}`;
  const [told, setTold] = useState<{ src: string; ok: boolean } | null>(null);
  const state = told?.src === src ? (told.ok ? "ready" : "failed") : "loading";

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const o = new ResizeObserver(([e]) => setRoom(e.contentRect.width));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    const late = setTimeout(() => setTold((x) => (x?.src === src ? x : { src, ok: false })), 25_000);
    const onMessage = (e: MessageEvent) => {
      if (e.source === frame.current?.contentWindow && e.data?.from === "klubo-preview") setTold({ src, ok: e.data.ok === true });
    };
    addEventListener("message", onMessage);
    return () => { clearTimeout(late); removeEventListener("message", onMessage); };
  }, [src]);

  // Sans choix, l'écran de la personne : sur un téléphone, l'article s'affiche comme sur un téléphone.
  const device: Device = picked ?? (room && room < 620 ? "mobile" : "desktop");
  const { w, h } = SIZE[device];
  const scale = room ? Math.min(1, room / w) : 1;
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="row between">
        <div className="chips" role="group" aria-label={t("device")}>
          {(["desktop", "mobile"] as const).map((d) => (
            <button key={d} type="button" className="chip pv-device" aria-pressed={device === d} onClick={() => setPicked(d)}>{t(d)}</button>
          ))}
        </div>
        <span role="status" className="s">{state === "loading" && td("loading")}</span>
      </div>
      {state === "failed" && <p className="msg err" role="alert" style={{ margin: 0 }}>{failed}</p>}
      <div ref={stage} className="pv-stage" hidden={state === "failed"} aria-busy={state === "loading"} style={{ height: h * scale }}>
        {room > 0 && (
          <iframe
            key={src}
            ref={frame}
            title={td("frame")}
            src={src}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            style={{ width: w, height: h, transform: `scale(${scale})`, marginLeft: Math.max(0, (room - w * scale) / 2) }}
          />
        )}
      </div>
    </div>
  );
}
