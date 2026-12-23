"use client";
import { useState } from "react";
import { setSuspended } from "@/lib/actions/editor";
import { Submit } from "@/components/Submit";

export function SuspendClient({ id, name, locale, suspended }: { id: string; name: string; locale: string; suspended: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const asking = confirming && !suspended;
  return (
    <section className="box">
      <div className="row between">
        <div style={{ flex: "1 1 380px" }}>
          <h2>{suspended ? "Ce client est suspendu" : asking ? `Suspendre ${name} ?` : "Suspendre ce client"}</h2>
          <p className="hint">{suspended ? "Sa page ne prend plus de nouveaux abonnés. Ses lecteurs actuels gardent leur accès." : "Sa page ne prendra plus de nouveaux abonnés. Ses lecteurs actuels garderont leur accès."}</p>
        </div>
        <form action={setSuspended} className="row">
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="suspended" value={suspended ? "0" : "1"} />
          {suspended ? <Submit className="ghost">Réactiver</Submit> : asking ? (
            <>
              <button className="ghost" type="button" onClick={() => setConfirming(false)}>Annuler</button>
              <Submit className="ghost danger">Oui, suspendre</Submit>
            </>
          ) : <button key="ask" className="ghost danger" type="button" onClick={() => setConfirming(true)}>Suspendre</button>}
        </form>
      </div>
    </section>
  );
}
