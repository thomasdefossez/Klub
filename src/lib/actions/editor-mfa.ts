"use server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hasSecondFactor, requireEditorAccount } from "@/lib/editor";
import { defaultLocale, isLocale } from "@/i18n/routing";

const loc = (fd: FormData) => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};

export type EnrollState = { error?: string; qr?: string; secret?: string } | undefined;

// Première fois : on crée le facteur et on montre le QR code. Refusé dès qu'un facteur vérifié existe
// (sinon un mot de passe volé suffirait à enregistrer un autre téléphone).
export async function enrollFactor(_: EnrollState, fd: FormData): Promise<EnrollState> {
  await requireEditorAccount(loc(fd));
  const supabase = await createClient();
  const { data: list, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) return { error: "Une erreur est survenue. Réessaie." };
  if (list.totp.length > 0) return { error: "La double authentification est déjà activée. Recharge la page." };
  for (const f of list.all) if (f.factor_type === "totp" && f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Klubo", issuer: "Klubo" });
  if (error) {
    console.error("mfa enroll failed", error.code);
    return { error: "L'activation n'a pas démarré. Réessaie." };
  }
  return { qr: data.totp.qr_code, secret: data.totp.secret };
}

export type CodeState = { error?: string } | undefined;

export async function verifyCode(_: CodeState, fd: FormData): Promise<CodeState> {
  const locale = loc(fd);
  await requireEditorAccount(locale);
  if (await hasSecondFactor()) redirect(`/${locale}/admin`);
  const raw = fd.get("code");
  const code = typeof raw === "string" ? raw.replace(/\s/g, "") : "";
  if (!/^\d{6}$/.test(code)) return { error: "Le code comporte 6 chiffres." };
  const supabase = await createClient();
  const { data: list } = await supabase.auth.mfa.listFactors();
  // Un facteur vérifié passe toujours avant une activation en cours
  const factor = list?.totp[0] ?? list?.all.find((f) => f.factor_type === "totp");
  if (!factor) return { error: "Active d'abord la double authentification." };
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  if (error) return { error: "Code refusé. Attends le prochain code et réessaie." };
  redirect(`/${locale}/admin`);
}
