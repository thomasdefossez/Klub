"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Copy } from "@/components/DomainCard";
import { PaywallSecret } from "@/components/PaywallSecret";
import { intlLocale, type Locale } from "@/i18n/routing";
import { checkInstall } from "@/lib/actions/paywall";
import { INSTALL_STEPS, TECHS, isInstalled, readProgress, stepsDone, type InstallCode, type InstallSeen, type InstallStep, type Progress } from "@/lib/install";

const never = () => () => {};
const TECH_NAME = { php: "PHP", node: "Node.js" };

function Snippet({ code }: { code: string }) {
  return (
    <div className={code.includes("\n") ? "snippet" : "snippet one"}>
      <pre tabIndex={0}><code>{code}</code></pre>
      <Copy text={code} />
    </div>
  );
}

type Props = {
  siteKey: string;
  code: InstallCode;
  /** Ce que Klubo a déjà reçu du site ; `null` si la base n'a pas répondu */
  initial: InstallSeen | null;
  secret: { date: string; hint: string } | null;
  canEdit: boolean;
};

/** « Installer sur ton site » : une étape à l'écran à la fois. Le script et le serveur sont vérifiés par Klubo, pas cochés à la main. */
export function InstallWizard({ siteKey, code, initial, secret, canEdit }: Props) {
  const t = useTranslations("paywall.wiz");
  const p = useTranslations("paywall");
  const locale = useLocale() as Locale;

  // La progression reste dans ce navigateur. Si le stockage est bloqué, l'assistant marche quand même, sans la retenir.
  const store = `klubo-install-${siteKey}`;
  const saved = useSyncExternalStore(never, () => { try { return localStorage.getItem(store) ?? ""; } catch { return ""; } }, () => "");
  const [local, setLocal] = useState<Progress | null>(null);
  const progress = local ?? readProgress(saved);
  const save = (change: Partial<Progress>) => {
    const next = { ...progress, ...change };
    setLocal(next);
    try { localStorage.setItem(store, JSON.stringify(next)); } catch { /* stockage bloqué */ }
  };

  const [seen, setSeen] = useState<InstallSeen>(initial ?? { script: null, server: null });
  const [check, setCheck] = useState<"idle" | "busy" | "nothing" | "failed">("idle");
  const done = stepsDone(progress, seen);
  const installed = isInstalled(seen);
  const [opened, setOpened] = useState<boolean | null>(null);
  // Lu une seule fois : l'encart ne doit pas se refermer au moment où la vérification réussit, ni quand la clé vient d'être créée
  const [wasInstalled] = useState(installed);
  const open = opened ?? (!wasInstalled && !progress.closed);

  const { step } = progress;
  const index = INSTALL_STEPS.indexOf(step);
  const title = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  // Au changement d'étape, la lecture reprend au titre (clavier, lecteur d'écran, téléphone)
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    title.current?.focus({ preventScroll: true });
    title.current?.closest("details")?.scrollIntoView({ block: "start" });
  }, [step]);
  const go = (to: InstallStep, change: Partial<Progress> = {}) => { moved.current = true; setCheck("idle"); save({ ...change, step: to }); };
  const next = (change?: Partial<Progress>) => go(INSTALL_STEPS[index + 1], change);

  const verify = useCallback(async (quiet: boolean) => {
    if (!quiet) setCheck("busy");
    const s = await checkInstall().catch(() => null);
    if (s) setSeen(s);
    if (!quiet) setCheck(s ? "nothing" : "failed");
  }, []);
  // Retour de l'onglet où l'article a été ouvert : on vérifie sans attendre le clic
  const waiting = open && ((step === "script" && !seen.script) || (step === "server" && !seen.server) || (step === "test" && !installed));
  useEffect(() => {
    if (!waiting) return;
    const back = () => { if (document.visibilityState === "visible") void verify(true); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [waiting, verify]);

  // Même fuseau au serveur et au navigateur : le texte ne change pas au chargement
  const when = (iso: string) => new Intl.DateTimeFormat(intlLocale[locale], { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris" }).format(new Date(iso));
  const status = (what: "script" | "server") => {
    const at = seen[what];
    return (
      <p className={at ? "wiz-seen ok" : "wiz-seen"}>
        <span className="tick" aria-hidden="true">{at ? "✓" : ""}</span>
        <span>{at ? t(`check.${what}.ok`, { date: when(at) }) : t(`check.${what}.wait`)}</span>
      </p>
    );
  };
  const checker = (...what: ("script" | "server")[]) => {
    const missing = what.filter((w) => !seen[w]);
    return (
      <div className="wiz-check">
        <div role="status" className="stack" style={{ gap: 10 }}>
          {what.map((w) => <div key={w}>{status(w)}</div>)}
          {check === "failed" && <p className="warn">{t("check.failed")}</p>}
          {check === "nothing" && missing.map((w) => <p key={w} className="hint">{t(`check.${w}.help`)}</p>)}
        </div>
        {missing.length > 0 && (
          <button type="button" className="ghost" aria-disabled={check === "busy"} onClick={() => { if (check !== "busy") void verify(false); }}>
            {check === "busy" ? t("check.busy") : t("check.go")}
          </button>
        )}
      </div>
    );
  };

  const serverCode = code.server[progress.tech ?? "other"];
  // Tout le guide en texte, pour la personne qui s'occupe du site. Jamais la clé secrète.
  const guide = [
    `1. ${t("script.title")}`, t("script.a"), code.script, t("script.b"), code.markup, t("script.keep"),
    `2. ${t("server.title")}`, t("server.why"), `${p("secretKey")} : ${t("server.keyLead")}`, t("server.codeLead"), serverCode, t("server.cache"),
    `3. ${t("link.title")}`, t("link.lead"), code.account,
    `4. ${t("cookies.title")}`, t("cookies.lead"), t("cookies.how"), code.consent, t("cookies.hint"),
    `5. ${t("test.title")}`, t("test.a"), t("test.b"), t("test.metered"),
  ].join("\n\n");

  const body: Record<InstallStep, ReactNode> = {
    site: (
      <>
        <p>{t("site.lead")}</p>
        <div className="tiles" role="radiogroup" aria-label={t("site.title")}>
          {TECHS.map((x) => (
            <label key={x} className="tile">
              <input type="radio" name="klubo-tech" checked={progress.tech === x} onChange={() => save({ tech: x })} />
              <span>{x === "other" ? t("site.otherName") : TECH_NAME[x]}<span className="hint wiz-sub">{t(`site.${x}`)}</span></span>
            </label>
          ))}
        </div>
        <div className="wiz-check">
          <div className="stack" style={{ gap: 4 }}>
            <strong>{t("site.dev")}</strong>
            <p className="hint">{t("site.devLead")}</p>
          </div>
          <Copy text={guide} label={t("site.devCopy")} />
        </div>
      </>
    ),
    script: (
      <>
        <p>{t("script.a")}</p>
        <Snippet code={code.script} />
        <p>{t("script.b")}</p>
        <Snippet code={code.markup} />
        <p className="hint">{t("script.keep")}</p>
        {checker("script")}
      </>
    ),
    server: (
      <>
        <p>{t("server.why")}</p>
        <div className="stack" style={{ gap: 8 }}>
          <h4>{p("secretKey")}</h4>
          <p>{t("server.keyLead")}</p>
          {secret && <p className="hint">{p("secretHint", secret)}</p>}
          <PaywallSecret hasSecret={!!secret} canEdit={canEdit} />
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <h4>{t("server.code")}</h4>
          <p>{t("server.codeLead")}</p>
          <Snippet code={serverCode} />
          <p className="hint">{t("server.cache")}</p>
        </div>
        {checker("server")}
      </>
    ),
    link: (
      <>
        <p>{t("link.lead")}</p>
        <Snippet code={code.account} />
      </>
    ),
    cookies: (
      <>
        <p>{t("cookies.lead")}</p>
        <Snippet code={code.consent} />
        <p>{t("cookies.how")}</p>
        <p className="hint">{t("cookies.hint")}</p>
      </>
    ),
    test: (
      <>
        <ol className="steps"><li>{t("test.a")}</li><li>{t("test.b")}</li></ol>
        <p className="hint">{t("test.metered")}</p>
        <h4>{t("test.recap")}</h4>
        {checker("script", "server")}
      </>
    ),
  };

  return (
    <details className="box domain" id="install" open={open}>
      <summary className="row between" onClick={(e) => { e.preventDefault(); setOpened(!open); }}>
        <span className="row"><h2>{p("install")}</h2>{installed && <span className="tag active">{t("installed")}</span>}</span>
        <span className="s domain-toggle">{t("toggle")}</span>
      </summary>
      <div className="wiz">
        <ol className="wiz-rail" aria-label={t("rail")}>
          {INSTALL_STEPS.map((s, i) => (
            <li key={s} className={done[s] ? "ok" : undefined}>
              <button type="button" aria-current={s === step ? "step" : undefined} onClick={() => go(s)}>
                <span className="tick" aria-hidden="true">{done[s] ? "✓" : i + 1}</span>
                <span className="wiz-name">{t(`name.${s}`)}</span>
                <span className="sr"> ({t(done[s] ? "done" : "todo")})</span>
              </button>
            </li>
          ))}
        </ol>
        {/* Toutes les étapes restent en place, cachées : la clé secrète, montrée une seule fois, survit à un aller-retour. */}
        {INSTALL_STEPS.map((s, i) => (
          <section key={s} className="wiz-step" hidden={s !== step} aria-labelledby={`install-${s}`}>
            <p className="hint">{t("count", { n: i + 1, total: INSTALL_STEPS.length })}</p>
            <h3 id={`install-${s}`} tabIndex={-1} ref={s === step ? title : undefined}>{t(`${s}.title`)}</h3>
            {body[s]}
            <div className="wiz-nav">
              {i > 0 && <button type="button" className="ghost" onClick={() => go(INSTALL_STEPS[i - 1])}>{t("back")}</button>}
              <span className="wiz-fwd">
                {(s === "link" || s === "cookies") && !done[s] && <button type="button" className="ghost" onClick={() => next()}>{t("later")}</button>}
                {s === "link" || s === "cookies"
                  ? <button type="button" className="btn" onClick={() => next({ [s]: true })}>{t(done[s] ? "next" : "didIt")}</button>
                  : s === "test"
                    ? <button type="button" className="btn" onClick={() => { save({ closed: true }); setOpened(false); }}>{t("finish")}</button>
                    : <button type="button" className="btn" disabled={s === "site" && !progress.tech} onClick={() => next()}>{t("next")}</button>}
              </span>
            </div>
          </section>
        ))}
      </div>
    </details>
  );
}
