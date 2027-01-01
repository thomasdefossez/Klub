"use client";
import { useActionState } from "react";
import { addPassReader, savePass } from "@/lib/actions/editor-pass";
import { Submit } from "@/components/Submit";

type Values = { id: string; name: string; price: string; commission: string; equal: string };

/** Les règles d'un pass, nouveau ou existant. `agreed` : des médias ont déjà donné leur accord. */
export function PassTermsForm({ locale, pass, agreed }: { locale: string; pass?: Values; agreed?: boolean }) {
  const [state, action] = useActionState(savePass, undefined);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="locale" value={locale} />
      {pass && <input type="hidden" name="id" value={pass.id} />}
      <label className="f">Nom du pass<input type="text" name="name" minLength={2} maxLength={60} required defaultValue={pass?.name} placeholder="Le pass des indépendants" /></label>
      <div className="pair">
        <label className="f">Prix par mois, en € TTC<input type="text" name="price" inputMode="decimal" required maxLength={8} defaultValue={pass?.price} /></label>
        <label className="f">Commission de Klubo, en % du HT<input type="text" name="commission" inputMode="decimal" required maxLength={4} defaultValue={pass?.commission ?? "25"} /></label>
        <label className="f">Part à égalité, en % du prix<input type="text" name="equal" inputMode="numeric" required maxLength={3} defaultValue={pass?.equal} /></label>
      </div>
      <p className="hint">La part à égalité aide les petits médias. Le reste va aux médias que chaque lecteur a lus, selon le nombre de jours.</p>
      <p className="hint">Klubo vend le pass à 2,1 % de TVA et chaque média lui facture sa part. Seuls les médias réglés à 2,1 % peuvent donner leur accord.</p>
      {agreed && <p className="hint"><b>Si tu changes le prix, la commission ou le partage, chaque média devra redonner son accord. Le pass est fermé chez lui en attendant.</b></p>}
      <div className="row"><Submit>{pass ? "Enregistrer" : "Créer le pass"}</Submit></div>
      <div role="status">
        {state?.ok && <p className="msg">Règles enregistrées.</p>}
        {state?.error && <p className="msg err">{state.error}</p>}
      </div>
    </form>
  );
}

export function PassReaderForm({ locale, id }: { locale: string; id: string }) {
  const [state, action] = useActionState(addPassReader, undefined);
  return (
    <form action={action} className="stack" style={{ gap: 10 }}>
      <input type="hidden" name="locale" value={locale} /><input type="hidden" name="id" value={id} />
      <label className="f">Adresse e-mail<input type="email" name="email" maxLength={120} required autoComplete="off" /></label>
      <div className="row"><Submit className="ghost">Ajouter</Submit></div>
      {state?.error && <p className="msg err" role="alert">{state.error}</p>}
    </form>
  );
}
