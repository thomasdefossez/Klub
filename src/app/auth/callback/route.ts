import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";

// Retour des liens e-mail et de Google : échange du code contre une session.
// `next` n'accepte qu'un chemin interne (/xx/...), jamais une URL externe (INP-08).
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const raw = request.nextUrl.searchParams.get("next") ?? "/en/app";
  const next = /^\/(en|fr|it|es|de)(\/[a-zA-Z0-9\-/?=&]*)?$/.test(raw) && !raw.startsWith("//") ? raw : "/en/app";
  const base = env().NEXT_PUBLIC_SITE_URL;
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      // Lien « mot de passe oublié » : on va toujours sur la page de nouveau mot de passe,
      // même si Supabase a renvoyé le lien vers la racine sans `next`.
      const { data } = await supabase.auth.getClaims();
      const amr = (data?.claims?.amr ?? []) as Array<string | { method?: string }>;
      const recovery = amr.some((a) => (typeof a === "string" ? a : a?.method) === "recovery");
      return NextResponse.redirect(`${base}${recovery ? `${next.slice(0, 3)}/reset` : next}`);
    }
  }
  // Lien expiré ou ouvert dans un autre navigateur
  if (next.slice(3).startsWith("/reset")) return NextResponse.redirect(`${base}${next.slice(0, 3)}/forgot?e=1`);
  return NextResponse.redirect(`${base}${next.slice(0, 3)}/login`);
}
