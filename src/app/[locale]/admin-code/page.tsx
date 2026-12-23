import { notFound, redirect } from "next/navigation";
import { isLocale } from "@/i18n/routing";
import { hasSecondFactor, requireEditorAccount } from "@/lib/editor";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "../(auth)/actions";
import { EditorCode } from "@/components/EditorCode";
import { Logo } from "@/components/Logo";

// Passage obligé avant l'espace éditeur : code à usage unique de l'application d'authentification.
export default async function EditorCodePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireEditorAccount(locale);
  if (await hasSecondFactor()) redirect(`/${locale}/admin`);
  const supabase = await createClient();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw new Error(`mfa factors: ${error.code}`);
  return (
    <div className="wrap" lang="fr">
      <header className="top">
        <Logo href={`/${locale}/admin-code`} />
        <form action={signOut}><input type="hidden" name="locale" value={locale} /><button className="ghost" type="submit">Se déconnecter</button></form>
      </header>
      <main className="stack" style={{ marginTop: 36, maxWidth: 560 }}>
        <EditorCode locale={locale} enrolled={data.totp.length > 0} />
      </main>
    </div>
  );
}
