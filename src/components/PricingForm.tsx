"use client";
import { useActionState, useState } from "react";
import { savePricing } from "@/lib/actions/editor";
import { monthlyCost, type Pricing } from "@/lib/pricing";
import { Submit } from "@/components/Submit";

const FIELDS: [keyof Pricing, string][] = [
  ["free", "Gratuit jusqu'à (abonnés)"],
  ["r10k", "Ensuite, jusqu'à 10 000 (€)"],
  ["r50k", "De 10 001 à 50 000 (€)"],
  ["above", "Au-delà de 50 000 (€)"],
];
const EXAMPLES = [1000, 1200, 14000, 60000];
const show = (k: keyof Pricing, v: number) => (k === "free" ? String(v) : v.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 3, useGrouping: false }));
const read = (v: string) => Number(v.trim().replace(",", ".")) || 0;

export function PricingForm({ locale, initial }: { locale: string; initial: Pricing }) {
  const [v, setV] = useState(() => Object.fromEntries(FIELDS.map(([k]) => [k, show(k, initial[k])])) as Record<keyof Pricing, string>);
  const [state, action] = useActionState(savePricing, undefined);
  const draft: Pricing = { free: read(v.free), r10k: read(v.r10k), r50k: read(v.r50k), above: read(v.above) };
  return (
    <form action={action} className="duo" style={{ alignItems: "flex-start" }}>
      <input type="hidden" name="locale" value={locale} />
      <section className="box">
        <h2>Prix par abonné actif et par mois</h2>
        {FIELDS.map(([k, label]) => (
          <label key={k} className="rate">{label}<input type="text" name={k} inputMode={k === "free" ? "numeric" : "decimal"} required maxLength={7} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></label>
        ))}
        <div><Submit>Enregistrer</Submit></div>
        {state?.error && <p className="msg err" role="alert">{state.error}</p>}
        {state?.ok && <p className="msg" role="status">Grille enregistrée pour le mois prochain.</p>}
      </section>
      <section className="box" style={{ background: "var(--cream)" }}>
        <h2>Ce que paierait un média</h2>
        {EXAMPLES.map((n) => (
          <div className="tier" key={n}><span>{n.toLocaleString("fr-FR")} abonnés</span><b>{monthlyCost(n, draft).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })} / mois</b></div>
        ))}
      </section>
    </form>
  );
}
