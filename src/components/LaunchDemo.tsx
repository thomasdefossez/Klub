"use client";
import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { useInView, useReducedMotion, useTween } from "@/lib/motion";

// Démonstration de l'accroche : une page d'abonnement se construit sous les yeux du visiteur, en 10 minutes.
// Chaque étape ajoute sa couche à la même page (CSS : .demo[data-step]). La fin de la barre de progression
// déclenche l'étape suivante : pas de minuteur, donc rien ne tourne quand la démo est en pause ou hors écran.
const MINUTES = [5, 8, 10, 10];
const LAST = MINUTES.length - 1;
const READERS = [["LM", "Léa M."], ["TB", "Tom B."], ["IK", "Inès K."]];
const SPARKS = [0, 45, 90, 135, 180, 225, 270, 315];

export function LaunchDemo() {
  const t = useTranslations("hook.demo");
  const tr = useTranslations();
  const f = useFormatter();
  const reduced = useReducedMotion();
  const [ref, inView] = useInView<HTMLDivElement>();
  const [chosen, setStep] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  // Animations réduites : la page terminée, sans défilement automatique. Les étapes restent cliquables.
  const step = chosen ?? (reduced ? LAST : 0);
  const minutes = useTween(inView || reduced ? MINUTES[step] : 0, 1400);
  const month = useTween(step >= 1 ? 9.9 : 0, 1100);
  const year = useTween(step >= 1 ? 99 : 0, 1300);
  const subs = useTween(step >= 3 ? 128 : 0, 2600);
  const eur = (v: number, d: number) => f.number(v, { style: "currency", currency: "EUR", minimumFractionDigits: d, maximumFractionDigits: d });

  return (
    <div className="demo" ref={ref} data-step={step} data-live={inView && !paused}>
      <p className="sr">{t("label")}</p>
      <div className="demo-win">
        <div className="demo-bar">
          <span className="demo-dots" aria-hidden="true"><i /><i /><i /></span>
          <span className="s">{t("example")}</span>
          {!reduced && (
            <button type="button" className="demo-pause" onClick={() => setPaused(!paused)} aria-label={paused ? t("play") : t("pause")}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d={paused ? "M7 4l13 8-13 8z" : "M6 4h4v16H6zM14 4h4v16h-4z"} /></svg>
            </button>
          )}
        </div>
        <div className="demo-page" aria-hidden="true">
          <div className="demo-paint" />
          <div className="demo-head">
            <b className="u">Nova</b>
            <span className="demo-state"><i>{t("draft")}</i><i>{t("online")}</i></span>
          </div>
          <div className="demo-plans">
            <div className="demo-slot"><div className="demo-plan">
              <b>{tr("offer.month")}</b><span className="demo-price">{eur(month, 2)}</span><span className="s">{tr("pub.perMonth")}</span>
            </div></div>
            <div className="demo-slot"><div className="demo-plan">
              <b>{tr("offer.year")}</b><span className="demo-price">{eur(year, 0)}</span><span className="s">{tr("pub.perYear")}</span>
            </div></div>
          </div>
          <div className="demo-slot demo-cta"><span>{tr("pub.subscribe")}</span></div>
          <div className="demo-pay">
            {[t("card"), "Apple Pay", "SEPA"].map((p) => (
              <span key={p}><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 8.5l3.5 3.5L13 4.5" pathLength="1" /></svg>{p}</span>
            ))}
          </div>
          <div className="demo-feed">
            {READERS.map(([initials, name]) => (
              <div key={name}><span className="av">{initials}</span><span><b>{name}</b><span className="s">{tr("activity.type.payment_paid")}</span></span></div>
            ))}
          </div>
        </div>
        <div className="demo-clock" aria-hidden="true">
          <svg viewBox="0 0 40 40" width="40" height="40"><circle cx="20" cy="20" r="17" /><path d="M20 20V8" style={{ transform: `rotate(${minutes * 36}deg)` }} /></svg>
          <span className="u">{Math.round(minutes)} min</span>
        </div>
        <div className="demo-sparks" aria-hidden="true">{SPARKS.map((a) => <i key={a} style={{ rotate: `${a}deg` }}><b>✦</b></i>)}</div>
        <div className="demo-count" aria-hidden="true"><b className="u">{f.number(Math.round(subs))}</b><span>{tr("dash.k.active")}</span></div>
      </div>
      <div className="demo-steps">
        {(["s1", "s2", "s3", "s4"] as const).map((k, i) => (
          <button type="button" key={k} aria-current={i === step ? "step" : undefined} data-done={i < step} onClick={() => setStep(i)}>
            <span className="demo-track"><i onAnimationEnd={() => setStep((i + 1) % MINUTES.length)} /></span>
            {t(k)}
          </button>
        ))}
      </div>
    </div>
  );
}
