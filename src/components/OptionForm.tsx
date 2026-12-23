"use client";
import { useActionState, useState } from "react";
import { saveOption, setClientOption } from "@/lib/actions/editor";
import type { OptionKey, OptionMode } from "@/lib/options-rules";
import { Submit } from "@/components/Submit";

/** Une ligne du catalogue de l'éditeur : comprise, payante ou cachée, et son prix. */
export function OptionForm({ locale, id, name, desc, mode, price, once, info }: { locale: string; id: OptionKey; name: string; desc: string; mode: OptionMode; price: string; once: boolean; info: string }) {
  const [m, setM] = useState<OptionMode>(mode);
  const [p, setP] = useState(price);
  const [state, action] = useActionState(saveOption, undefined);
  const dirty = m !== mode || (m === "paid" && p !== price);
  return (
    <form action={action} className="cat">
      <input type="hidden" name="locale" value={locale} /><input type="hidden" name="key" value={id} />
      <div className="cat-what"><b>{name}</b><p className="hint">{desc}</p><p className="hint"><b>{info}</b></p></div>
      <select name="mode" aria-label={`Réglage : ${name}`} value={m} onChange={(e) => setM(e.target.value as OptionMode)}>
        <option value="off">Cachée</option><option value="paid">Payante</option><option value="incl">Comprise pour tous</option>
      </select>
      {m === "paid" && <label className="cat-price"><input type="text" name="price" inputMode="decimal" required maxLength={8} placeholder="Prix" aria-label={`Prix hors taxes : ${name}`} value={p} onChange={(e) => setP(e.target.value)} />{once ? "€ HT, une fois" : "€ HT / mois"}</label>}
      {dirty && <Submit className="ghost">Enregistrer</Submit>}
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0, flexBasis: "100%" }}>{state.error}</p>}
    </form>
  );
}

const STATES = [["no", "Non activée"], ["on", "Activée, payante"], ["gift", "Offerte"], ["stop", "S'arrête en fin de mois"]] as const;

/** L'option d'un client, réglée par l'éditeur. */
export function ClientOptionForm({ locale, client, id, name, once, state: current, price }: { locale: string; client: string; id: OptionKey; name: string; once: boolean; state: string; price: string }) {
  const [v, setV] = useState(current);
  const [state, action] = useActionState(setClientOption, undefined);
  return (
    <form action={action} className="cat">
      <input type="hidden" name="locale" value={locale} /><input type="hidden" name="client" value={client} /><input type="hidden" name="key" value={id} />
      <div className="cat-what"><b>{name}</b><p className="hint">{price}</p></div>
      <select name="state" aria-label={name} value={v} onChange={(e) => setV(e.target.value)}>
        {STATES.filter(([k]) => k !== "stop" || (!once && (current === "on" || current === "stop"))).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      {v !== current && <Submit className="ghost">Enregistrer</Submit>}
      {v !== current && v === "on" && current !== "stop" && <p className="hint" style={{ flexBasis: "100%" }}>Ce client sera facturé dès maintenant pour cette option. Vérifie qu&apos;il est d&apos;accord.</p>}
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0, flexBasis: "100%" }}>{state.error}</p>}
    </form>
  );
}
