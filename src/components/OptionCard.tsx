"use client";
import { useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { activateOption, addPaymentMethod, setOptionEnding } from "@/lib/actions/options";
import type { OptionKey } from "@/lib/options-rules";
import { Submit } from "@/components/Submit";

export function AddMethod({ label, className = "btn" }: { label: string; className?: string }) {
  const t = useTranslations("opt");
  const locale = useLocale();
  const [state, action] = useActionState(addPaymentMethod, undefined);
  return (
    <form action={action} className="stack" style={{ gap: 10, alignItems: "flex-start" }}>
      <input type="hidden" name="locale" value={locale} />
      <Submit className={className}>{label}</Submit>
      {state?.error && <p className="msg err" role="alert" style={{ margin: 0 }}>{t(`err.${state.error}`)}</p>}
    </form>
  );
}

export type OptionView = {
  key: OptionKey; once: boolean;
  state: "no" | "on" | "gift" | "stop" | "soon";
  tag: string | null; price: string | null; newPrice: string | null;
  cents: number | null;
  /** Détail affiché avant de confirmer : une ligne par montant, puis les conditions. */
  detail: { label: string; amount: string }[]; terms: string;
};

export function OptionCard({ o, manage, method }: { o: OptionView; manage: boolean; method: boolean }) {
  const t = useTranslations("opt");
  const locale = useLocale();
  const [asking, setAsking] = useState(false);
  const [bought, activate] = useActionState(activateOption, undefined);
  const [ended, setEnding] = useActionState(setOptionEnding, undefined);
  const name = t(`n.${o.key}`);
  const buyable = manage && o.state === "no" && o.cents !== null;
  const open = asking && buyable;
  const error = (open ? bought : ended)?.error;
  const hidden = <><input type="hidden" name="locale" value={locale} /><input type="hidden" name="key" value={o.key} /></>;
  return (
    <article className={`opt ${o.state === "on" || o.state === "gift" ? "on" : open ? "ask" : ""}`}>
      <div className="opt-top">
        <div className="opt-what">
          <div className="row" style={{ gap: "4px 10px" }}><h3>{name}</h3>{o.tag && <span className={`tag ${o.state === "stop" ? "pending" : o.state === "soon" ? "" : "active"}`}>{o.tag}</span>}</div>
          <p className="hint">{t(`d.${o.key}`)}</p>
          {o.newPrice && <p className="hint"><b>{o.newPrice}</b></p>}
        </div>
        <div className="row">
          {o.price && <b>{o.price}</b>}
          {buyable && !open && <button type="button" className="btn" aria-label={`${t(o.once ? "order" : "activate")} : ${name}`} onClick={() => setAsking(true)}>{t(o.once ? "order" : "activate")}</button>}
          {manage && !o.once && (o.state === "on" || o.state === "stop") && (
            <form action={setEnding}>
              {hidden}<input type="hidden" name="ending" value={o.state === "on" ? "1" : "0"} />
              <Submit className="ghost" aria-label={`${t(o.state === "on" ? "stop" : "keep")} : ${name}`}>{t(o.state === "on" ? "stop" : "keep")}</Submit>
            </form>
          )}
        </div>
      </div>
      {open && (
        <div className="opt-ask">
          {o.detail.map((d) => <div className="row between" style={{ flexWrap: "nowrap" }} key={d.label}><span>{d.label}</span><b style={{ whiteSpace: "nowrap" }}>{d.amount}</b></div>)}
          <p className="hint">{method ? o.terms : t("needMethod")}</p>
          <div className="row" style={{ alignItems: "flex-start" }}>
            {method ? <form action={activate}>{hidden}<input type="hidden" name="price" value={o.cents!} /><Submit>{t("confirm")}</Submit></form> : <AddMethod label={t("addMethod")} />}
            <button type="button" className="ghost" onClick={() => setAsking(false)}>{t("cancel")}</button>
          </div>
        </div>
      )}
      {error && <p className="msg err" role="alert" style={{ margin: 0 }}>{t(`err.${error}`)}</p>}
    </article>
  );
}
