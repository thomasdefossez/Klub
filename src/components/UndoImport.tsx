"use client";
import { useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Submit } from "@/components/Submit";
import { undoImport } from "@/lib/actions/import";

/** Annule une reprise récente, en deux temps : les personnes ajoutées sont retirées, sauf celles qui paient déjà par Klubo. */
export function UndoImport({ id }: { id: string }) {
  const t = useTranslations("import.undo");
  const locale = useLocale();
  const [asking, setAsking] = useState(false);
  const [state, action] = useActionState(undoImport, undefined);
  if (!asking) return <div><button type="button" className="ghost" onClick={() => setAsking(true)}>{t("open")}</button></div>;
  return (
    <form action={action} className="stack" style={{ gap: 10 }}>
      <input type="hidden" name="id" value={id} /><input type="hidden" name="locale" value={locale} />
      <p>{t("ask")}</p>
      {state?.error && <p className="msg err" role="alert">{t("error")}</p>}
      <div className="row"><Submit className="ghost danger">{t("yes")}</Submit><button type="button" className="ghost" onClick={() => setAsking(false)}>{t("no")}</button></div>
    </form>
  );
}
