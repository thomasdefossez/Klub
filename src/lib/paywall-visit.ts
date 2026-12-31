import "server-only";
import { articleKey, decide, monthOf, withGift, type Visitor } from "@/lib/meter";
import { openVisitor, signVisitor } from "@/lib/paywall";
import { GIFT_READ_DAYS, type PaywallSettings } from "@/lib/paywall-settings";

export const VISITOR_DAYS = 365;

/** Applique les règles du média à une visite. `visitor` n'est renvoyé que si le cookie doit changer. */
export function visit(tenantId: string, rules: PaywallSettings, body: { visitor?: unknown; page?: unknown; ref?: unknown }) {
  const d = decide(tenantId, rules, openVisitor(body.visitor), body);
  return { access: d.access, reason: d.reason, ...(d.visitor && { visitor: signVisitor(d.visitor) }) };
}

/** Le visiteur vient de laisser son e-mail : on le note dans son cookie, puis on lui ouvre l'article. */
export function visitAfterSignup(tenantId: string, rules: PaywallSettings, body: { visitor?: unknown; page?: unknown }) {
  const old = openVisitor(body.visitor);
  const v: Visitor = { ...(old?.t === tenantId ? old : { t: tenantId, m: monthOf(new Date()), p: [] }), n: 1 };
  const d = decide(tenantId, rules, v, body);
  return { access: d.access, visitor: signVisitor(d.visitor ?? v) };
}

/** L'ami vient de laisser son e-mail contre un article offert : l'article s'ouvre pour lui, et rien d'autre. */
export function visitorWithGift(tenantId: string, body: { visitor?: unknown; page?: unknown }) {
  return signVisitor(withGift(tenantId, openVisitor(body.visitor), articleKey(body.page)!, GIFT_READ_DAYS));
}
