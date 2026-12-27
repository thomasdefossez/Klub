"use client";
import { useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { askAssistant, handOver, type AssistantState } from "@/lib/actions/assistant";
import { changeCard, keepPlan, resumeSubscription } from "@/lib/actions/reader";
import type { AssistantAction } from "@/lib/assistant-facts";
import { Submit } from "@/components/Submit";

const FORMS = { card: changeCard, keep: keepPlan, resume: resumeSubscription } as const;
const ERR = { tooMany: "assist.tooMany", unavailable: "assist.unavailable", notSent: "assist.notSent" } as const;

// Assistant IA, en bulle de messagerie : il répond et propose au plus un bouton, qui mène aux actions habituelles de la page.
// <details> et non un état seul : la bulle s'ouvre aussi avant le chargement du JavaScript. Son <summary> ouvre et ferme.
export function ReaderAssistant({ slug, brand, home, canContact, tickets, initial }: { slug: string; brand: string; home: string; canContact: boolean; tickets: boolean; initial: AssistantState }) {
  const t = useTranslations();
  const locale = useLocale();
  // Une seule file d'état pour les questions et la transmission : le champ « intent » choisit l'action
  const [state, action, pending] = useActionState<AssistantState, FormData>((prev, fd) => (fd.get("intent") === "contact" ? handOver(prev, fd) : askAssistant(prev, fd)), initial);
  const [asked, setAsked] = useState("");
  const [open, setOpen] = useState(state !== initial);
  const launcher = useRef<HTMLElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  // Le dernier message reste visible, comme dans une messagerie
  useEffect(() => {
    if (open) log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [open, pending, state]);
  // Pas de focus sur un écran tactile : le clavier cacherait la conversation
  useEffect(() => {
    if (open && !pending && window.matchMedia("(hover:hover)").matches) field.current?.focus({ preventScroll: true });
  }, [open, pending]);
  // Dans onSubmit et non dans l'action : la question s'affiche tout de suite, sans attendre la réponse
  const show = (e: FormEvent<HTMLFormElement>) => {
    const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    setAsked(String(fd.get("suggestion") ?? fd.get("question") ?? "").trim());
  };
  const hidden = (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="slug" value={slug} />
    </>
  );
  const contact = canContact && !state.handed && state.messages.length > 0;
  return (
    <details
      className="chat"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        setOpen(false);
        launcher.current?.focus();
      }}
    >
      <summary ref={launcher} className="chat-launch" aria-label={open ? t("assist.close") : undefined}>
        {open ? <Icon d="M6 6l12 12M18 6L6 18" /> : <><Icon d={BUBBLE} /><span>{t("assist.open")}</span></>}
      </summary>
      <section className="chat-panel" aria-labelledby="assist-title">
        <header className="chat-head">
          <span className="chat-face"><Icon d={BUBBLE} /></span>
          <div>
            <h2 id="assist-title">{brand}</h2>
            <p>{t("assist.role")}</p>
          </div>
        </header>
        <div className="chat-log" ref={log} role="log" aria-live="polite" aria-busy={pending} tabIndex={0} aria-label={t("assist.role")}>
          <p className="chat-note">{t(tickets ? "assist.noticeTickets" : "assist.notice")}</p>
          <p className="chat-a">{t("assist.hello", { brand })}</p>
          {state.messages.map((m, i) => (
            <div className="chat-turn" key={i}>
              <p className="chat-q"><span className="sr">{t("assist.you")} </span>{m.q}</p>
              <p className="chat-a"><span className="sr">{t("assist.name")} </span>{m.a}</p>
            </div>
          ))}
          {pending && asked && <p className="chat-q">{asked}</p>}
          {pending && asked && <p className="chat-a chat-dots"><span className="sr">{t("assist.thinking")}</span><i /><i /><i /></p>}
          {!pending && state.action && state.action.kind !== "contact" && <ActionButton a={state.action} home={home} hidden={hidden} />}
          {!pending && state.handed && <p className="msg" role="status">{t("assist.handed")}</p>}
          {!pending && state.error && <p className="msg err" role="alert">{t(ERR[state.error])}</p>}
          {!pending && contact && (
            <form action={action} onSubmit={show} className="chat-contact">
              {hidden}
              <input type="hidden" name="intent" value="contact" />
              <Submit className={state.action?.kind === "contact" ? "pub-btn pub-auto" : "pub-link"}>{t("assist.contact")}</Submit>
              <p>{t("assist.contactHelp")}</p>
            </form>
          )}
          {state.messages.length === 0 && !pending && (
            <form action={action} onSubmit={show} className="chat-chips">
              {hidden}
              {(["s1", "s2", "s3"] as const).map((k) => (
                <button key={k} type="submit" className="pub-chip" name="suggestion" value={t(`assist.${k}`)}>{t(`assist.${k}`)}</button>
              ))}
            </form>
          )}
        </div>
        <form action={action} onSubmit={show} className="chat-ask">
          {hidden}
          <label>
            <span className="sr">{t("assist.label")}</span>
            <textarea
              ref={field}
              key={`${state.messages.length}-${state.draft ?? ""}`}
              name="question"
              rows={1}
              maxLength={500}
              required
              defaultValue={state.draft}
              placeholder={t("assist.placeholder")}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (!pending) e.currentTarget.form?.requestSubmit();
                }
              }}
            />
          </label>
          <Submit className="chat-send" aria-label={t("assist.send")}><Icon d="M12 19V5M6 11l6-6 6 6" /></Submit>
        </form>
      </section>
    </details>
  );
}

const BUBBLE = "M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM8 11h.01M12 11h.01M16 11h.01";

function Icon({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

function ActionButton({ a, home, hidden }: { a: Exclude<AssistantAction, { kind: "contact" }>; home: string; hidden: React.ReactNode }) {
  const t = useTranslations();
  const f = useFormatter();
  if (a.kind === "card" || a.kind === "keep" || a.kind === "resume") {
    return (
      <form action={FORMS[a.kind]}>
        {hidden}
        <input type="hidden" name="sub" value={a.sub} />
        <Submit className="pub-btn pub-auto">{t(a.kind === "card" ? "reader.changeCard" : a.kind === "keep" ? "reader.switch.undo" : "reader.resume")}</Submit>
      </form>
    );
  }
  if (a.kind === "invoice") {
    const date = f.dateTime(new Date(a.date * 1000), { dateStyle: "long", timeZone: "Europe/Paris" });
    return <div><a className="pub-btn pub-auto" href={a.url} target="_blank" rel="noopener noreferrer">{t(a.paid ? "assist.invoice" : "assist.payInvoice", { date })}</a></div>;
  }
  const [href, label] =
    a.kind === "cancel" ? [`?cancel=${encodeURIComponent(a.sub)}`, t("reader.cancel")] : a.kind === "switch" ? [`?switch=${encodeURIComponent(a.sub)}`, t(`reader.switch.${a.to}`)] : [home, t("mail.ended.cta")];
  return <div><a className="pub-btn pub-auto" href={href}>{label}</a></div>;
}
