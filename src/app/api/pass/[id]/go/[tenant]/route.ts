import { randomBytes } from "node:crypto";
import { defaultLocale, isLocale } from "@/i18n/routing";
import { openPass, passSession, passTicket } from "@/lib/pass";
import { uuidSchema } from "@/lib/validation";

// « Lire » depuis la page du pass : un billet neuf, puis le site du média. Le billet est après le # : il n'est envoyé à aucun
// serveur, et paywall.js l'efface de l'adresse. Le média ne sait pas de quelle page vient le lecteur (no-referrer).
export async function GET(req: Request, { params }: { params: Promise<{ id: string; tenant: string }> }) {
  const { id, tenant } = await params;
  const l = new URL(req.url).searchParams.get("l");
  const go = (to: string) => new Response(null, { status: 303, headers: { Location: to, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  const pass = await openPass(id);
  if (!pass || !uuidSchema.safeParse(tenant).success) return new Response("Not found", { status: 404 });
  const reader = await passSession(pass.id);
  const ticket = randomBytes(32).toString("base64url");
  const site = reader && (await passTicket(pass.id, reader, tenant, ticket));
  return go(site ? `${site}#klubo-pass=${ticket}` : `/${isLocale(l) ? l : defaultLocale}/pass/${pass.id}`);
}
