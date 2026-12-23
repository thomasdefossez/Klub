"use client";
import { useActionState, useState, type FormEvent } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { askAssistant, handOver, type AssistantState } from "@/lib/actions/assistant";
import { changeCard, keepPlan, resumeSubscription } from "@/lib/actions/reader";
import type { AssistantAction } from "@/lib/assistant-facts";
import { Submit } from "@/components/Submit";

const FORMS = { card: changeCard, keep: keepPlan, resume: resumeSubscription } as const;
const ERR = { tooMany: "assist.tooMany", unavailable: "assist.unavailable", notSent: "assist.notSent" } as const;

// Assistant IA : il répond et propose au plus un bouton, qui mène aux actions habituelles de la page.
export function ReaderAssistant({ slug, home, canContact, initial }: { slug: string; home: string; canContact: boolean; initial: AssistantState }) {
  const t = useTranslations();
  const locale = useLocale();
  // Une seule file d'état pour les questions et la transmission : le champ « intent » choisit l'action
  const [state, action, pending] = useActionState<AssistantState, FormData>((prev, fd) => (fd.get("intent") === "contact" ? handOver(prev, fd) : askAssistant(prev, fd)), initial);
  const [asked, setAsked] = useState("");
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
    <section className="pub-card" aria-labelledby="assist-title">
      <h2 id="assist-title">{t("assist.title")}</h2>
      <p className="s">{t("assist.notice")}</p>
      <div className="pub-chat" role="log" aria-live="polite" aria-busy={pending}>
        {state.messages.map((m, i) => (
          <div className="pub-chat" key={i}>
            <p className="pub-q"><span className="sr">{t("assist.you")} </span>{m.q}</p>
            <p className="pub-a"><span className="sr">{t("assist.name")} </span>{m.a}</p>
          </div>
        ))}
        {pending && asked && <p className="pub-q">{asked}</p>}
        {pending && asked && <p className="pub-a">{t("assist.thinking")}</p>}
      </div>
      {!pending && state.action && state.action.kind !== "contact" && <ActionButton a={state.action} home={home} hidden={hidden} />}
      {!pending && state.handed && <p className="msg" role="status">{t("assist.handed")}</p>}
      {!pending && state.error && <p className="msg err" role="alert">{t(ERR[state.error])}</p>}
      {!pending && contact && (
        <form action={action} onSubmit={show}>
          {hidden}
          <input type="hidden" name="intent" value="contact" />
          <Submit className={state.action?.kind === "contact" ? "pub-btn pub-auto" : "pub-link"}>{t("assist.contact")}</Submit>
          <p className="s">{t("assist.contactHelp")}</p>
        </form>
      )}
      {state.messages.length === 0 && (
        <form action={action} onSubmit={show} className="pub-bar" style={{ gap: 8 }}>
          {hidden}
          {(["s1", "s2", "s3"] as const).map((k) => (
            <button key={k} type="submit" className="pub-chip" name="suggestion" value={t(`assist.${k}`)} disabled={pending}>{t(`assist.${k}`)}</button>
          ))}
        </form>
      )}
      <form action={action} onSubmit={show} className="pub-ask">
        {hidden}
        <label>
          <span className="sr">{t("assist.label")}</span>
          <textarea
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
        <Submit className="pub-btn pub-auto">{t("assist.send")}</Submit>
      </form>
    </section>
  );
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
