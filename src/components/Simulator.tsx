"use client";
import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { useInView, useTween } from "@/lib/motion";

const STEPS = [300, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000];

// Simulateur indicatif : la facturation réelle est calculée côté serveur (PAY-08).
export function Simulator({ free, tiers }: { free: number; tiers: Array<{ upTo: number | null; rate: number }> }) {
  const t = useTranslations("sim");
  const tc = useTranslations("common");
  const f = useFormatter();
  const [i, setI] = useState(4);
  const n = STEPS[i];
  let prev = free;
  let total = 0;
  const rows = [{ label: `0 – ${f.number(free)}`, rate: 0, amount: 0 }];
  for (const tier of tiers) {
    const cap = tier.upTo ?? Infinity;
    const q = Math.max(0, Math.min(n, cap) - prev);
    total += q * tier.rate;
    rows.push({ label: tier.upTo ? `${f.number(prev + 1)} – ${f.number(tier.upTo)}` : t("andUp", { from: f.number(prev + 1) }), rate: tier.rate, amount: q * tier.rate });
    prev = cap;
  }
  const eur = (v: number, d = 0, max = d) => f.number(v, { style: "currency", currency: "EUR", maximumFractionDigits: max, minimumFractionDigits: d });
  // Le prix monte depuis zéro quand le simulateur arrive à l'écran, puis glisse d'une valeur à l'autre.
  const [ref, inView] = useInView<HTMLDivElement>();
  const [seen, setSeen] = useState(false);
  if (inView && !seen) setSeen(true);
  const shown = useTween(seen ? total : 0, 700);
  return (
    <div className="sim" ref={ref}>
      <div className="row between">
        <label htmlFor="subs" style={{ fontWeight: 700 }}>{t("howMany")}</label>
        <span className="u" style={{ fontSize: 22, fontWeight: 900 }}>{f.number(n)}</span>
      </div>
      <input id="subs" type="range" min={0} max={STEPS.length - 1} value={i} aria-valuetext={f.number(n)} onChange={(e) => setI(Number(e.target.value))} />
      <div className="row between">
        <span><span className="price">{eur(shown)}</span> <span className="s">{tc("perMonth")}</span></span>
        <span className="s">{total === 0 ? t("free", { free: f.number(free) }) : t("perSub", { amount: eur(total / n, 3) })}</span>
      </div>
      <div>
        {rows.map((r) => (
          <div className="tier" key={r.label}>
            <span>{r.label} · {r.rate ? eur(r.rate, 2, 3) : t("tierFree")}</span>
            <b>{r.amount ? eur(r.amount) : "·"}</b>
          </div>
        ))}
      </div>
      <span className="note">{t("note")}</span>
    </div>
  );
}
