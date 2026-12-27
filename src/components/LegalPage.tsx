import { getFormatter, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import type { Block, LegalDoc } from "@/content/legal";
import { SitePage } from "@/components/SitePage";

/** [[…]] = à compléter, **…** = important. */
function Text({ children }: { children: string }) {
  return children.split(/(\[\[.+?\]\]|\*\*.+?\*\*)/).map((part, i) =>
    part.startsWith("[[") ? <mark key={i}>{part.slice(2, -2)}</mark> : part.startsWith("**") ? <b key={i}>{part.slice(2, -2)}</b> : part,
  );
}

function Content({ block }: { block: Block }) {
  if (typeof block === "string") return <p><Text>{block}</Text></p>;
  if ("list" in block) return <ul>{block.list.map((l) => <li key={l}><Text>{l}</Text></li>)}</ul>;
  return (
    <div className="legal-table" tabIndex={0} role="group" aria-label={block.head.join(", ")}>
      <table>
        <thead><tr>{block.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{block.rows.map(([first, ...rest]) => <tr key={first}><th scope="row"><Text>{first}</Text></th>{rest.map((c, i) => <td key={i}><Text>{c}</Text></td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** Page légale : texte français, avec un avertissement traduit tant que c'est un brouillon. */
export async function LegalPage({ locale, title, doc }: { locale: Locale; title: string; doc: LegalDoc }) {
  const t = await getTranslations({ locale, namespace: "legal" });
  const f = await getFormatter({ locale });
  return (
    <SitePage locale={locale} title={title} lead={t("updated", { date: f.dateTime(new Date(doc.updated), { dateStyle: "long", timeZone: "UTC" }) })}>
      <p className="msg legal-draft">{t("draft")}{locale !== "fr" && <> {t("frenchOnly")}</>}</p>
      <div className="legal" lang="fr">
        <nav aria-label="Sommaire">
          <ol>{doc.sections.map((s) => <li key={s.id}><a href={`#${s.id}`}>{s.title}</a></li>)}</ol>
        </nav>
        <article>
          <p>{doc.intro}</p>
          {doc.sections.map((s, i) => (
            <section key={s.id} id={s.id}>
              <h2>{i + 1}. {s.title}</h2>
              {s.blocks.map((b, n) => <Content key={n} block={b} />)}
            </section>
          ))}
        </article>
      </div>
    </SitePage>
  );
}
