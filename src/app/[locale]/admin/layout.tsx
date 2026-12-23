import { notFound } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { requireEditor } from "@/lib/editor";
import { signOut } from "../(auth)/actions";
import { EditorTabs } from "@/components/EditorTabs";
import { Logo } from "@/components/Logo";

// Espace de l'éditeur de Klubo. Textes en français seulement : une seule personne l'utilise.
export default async function EditorLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireEditor(locale);
  return (
    <div className="wrap" lang="fr">
      <header className="top">
        <div className="row"><Logo href={`/${locale}/admin`} /><span className="tag" style={{ background: "var(--ink)", color: "var(--yel)" }}>Éditeur</span></div>
        <EditorTabs base={`/${locale}/admin`} />
        <form action={signOut}><input type="hidden" name="locale" value={locale} /><button className="ghost" type="submit">Se déconnecter</button></form>
      </header>
      <main className="stack" style={{ marginTop: 28 }}>{children}</main>
    </div>
  );
}
