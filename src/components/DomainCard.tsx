"use client";
import { useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { checkDomain, connectDomain, disconnectDomain, type DomainState } from "@/lib/actions/domain";
import { Submit } from "@/components/Submit";

type Rec = { type: string; name: string; value: string };
export type DomainRow = { hostname: string; verified: boolean; dns_ok: boolean; records: Rec[]; checked_at: string | null } | null;

export function Copy({ text, label }: { text: string; label?: string }) {
  const t = useTranslations("domain");
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="ghost" style={{ minHeight: 34, padding: "0 12px", fontSize: 13 }} onClick={(e) => { e.preventDefault(); e.stopPropagation(); navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }); }}>
      {done ? t("copied") : (label ?? t("copy"))}
    </button>
  );
}

function Err({ state }: { state: DomainState }) {
  const t = useTranslations();
  if (!state?.error) return null;
  return <p className="msg err" role="alert">{state.error === "genericError" ? t("common.genericError") : t(`domain.err.${state.error}`)}</p>;
}

export function DomainCard({ domain, fallbackUrl, canEdit, available }: { domain: DomainRow; fallbackUrl: string; canEdit: boolean; available: boolean }) {
  const t = useTranslations("domain");
  const locale = useLocale();
  const [cState, cAction] = useActionState(connectDomain, undefined);
  const [vState, vAction] = useActionState(checkDomain, undefined);
  const [dState, dAction] = useActionState(disconnectDomain, undefined);
  const active = !!domain && domain.verified && domain.dns_ok;
  const url = active ? `https://${domain!.hostname}` : fallbackUrl;

  // Compact : une ligne avec l'adresse ; le reste se déplie (ouvert d'office tant que le DNS est en attente)
  return (
    <details className="box domain" open={!!domain && !active}>
      <summary className="row between">
        <span className="row" style={{ gap: 10 }}>
          <b>{t("title")}</b>
          <a href={url} target="_blank" rel="noopener" onClick={(e) => e.stopPropagation()} style={{ overflowWrap: "anywhere" }}>{url.replace(/^https?:\/\//, "")}</a>
          {domain && <span className={`tag ${active ? "active" : "pending"}`}>{active ? t("active") : t("pending")}</span>}
        </span>
        <span className="row" style={{ gap: 8 }}>
          <Copy text={url} />
          <span className="s domain-toggle">{domain ? t("manage") : t("customize")}</span>
        </span>
      </summary>
      <div className="stack" style={{ gap: 12, marginTop: 12 }}>
      {domain && (
        <div className="row between" style={{ gap: 10, flexWrap: "wrap" }}>
          <span className="row" style={{ gap: 8 }}>
            <b style={{ overflowWrap: "anywhere" }}>{domain.hostname}</b>
            <span className={`tag ${active ? "active" : "pending"}`}>{active ? t("active") : t("pending")}</span>
          </span>
          {canEdit && (
            <form action={dAction} onSubmit={(e) => { if (!confirm(t("removeConfirm", { host: domain.hostname }))) e.preventDefault(); }}>
              <input type="hidden" name="locale" value={locale} />
              <Submit className="ghost danger">{t("remove")}</Submit>
            </form>
          )}
        </div>
      )}
      <Err state={dState} />
      {!domain && (
        <>
          <p className="s">{t("intro")}</p>
          {canEdit && available ? (
            <form action={cAction} className="stack" style={{ gap: 10 }}>
              <input type="hidden" name="locale" value={locale} />
              <label className="f">{t("label")}<input type="text" name="hostname" inputMode="url" autoComplete="off" spellCheck={false} maxLength={253} placeholder="abonnement.monsite.fr" required /></label>
              <p className="s">{t("tipSub")}</p>
              <div><Submit className="ghost">{t("connect")}</Submit></div>
              <Err state={cState} />
            </form>
          ) : (
            <p className="s">{canEdit ? t("err.unavailable") : t("readonly")}</p>
          )}
        </>
      )}

      {domain && !active && (
        <div className="stack" style={{ gap: 12 }}>
          <ol className="steps">
            <li>{t("step1")}</li>
            <li>
              {t("step2")}
              <div className="dns" role="table" aria-label={t("records")}>
                <div className="dns-h" role="row"><span role="columnheader">{t("type")}</span><span role="columnheader">{t("name")}</span><span role="columnheader">{t("value")}</span><span /></div>
                {domain.records.map((r) => (
                  <div className="dns-r" role="row" key={r.type + r.name + r.value}>
                    <span role="cell"><b>{r.type}</b></span>
                    <span role="cell"><code>{r.name}</code></span>
                    <span role="cell"><code>{r.value}</code></span>
                    <span role="cell"><Copy text={r.value} /></span>
                  </div>
                ))}
              </div>
              <span className="s">{t("cloudflare")}</span>
            </li>
            <li>{t("step3")}</li>
            <li>{t("step4")}</li>
          </ol>
          {canEdit && (
            <form action={vAction}>
              <input type="hidden" name="locale" value={locale} />
              <Submit className="ghost">{t("check")}</Submit>
              {vState?.ok && <p className="s" role="status">{t("stillPending")}</p>}
              <Err state={vState} />
            </form>
          )}
        </div>
      )}

      {domain && active && <p className="s">{t("activeLead")}</p>}

      </div>
    </details>
  );
}
