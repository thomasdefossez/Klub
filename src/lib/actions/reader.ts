"use server";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { defaultLocale, intlLocale, isLocale, type Locale } from "@/i18n/routing";
import { recordLater } from "@/lib/activity";
import { adminClient } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { checkCode, normEmail, type Site } from "@/lib/paywall";
import { sendReaderCode } from "@/lib/reader-code";
import { closeReaderSession, currentReader, loadAccount, openReaderSession, readerUrls, siteBySlug, type Reader } from "@/lib/reader-account";
import { changeMethod } from "@/lib/mollie-billing";
import { nextOffer, planMonthly, previewYearly, releaseSchedule, switchToYearly } from "@/lib/reader-plan";
import { brandEmailHtml, emailConfigured, sendEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { BRAND_DEFAULT, HEX, logoUrl } from "@/lib/brand";

// Actions de l'espace abonné. Chacune relit la session du lecteur et vérifie que l'abonnement visé est bien le sien.

const localeOf = (fd: FormData): Locale => {
  const l = fd.get("locale");
  return isLocale(l) ? l : defaultLocale;
};

export type LoginState = { step: "email" | "code"; email?: string; error?: "invalidEmail" | "tooMany" | "unavailable" | "badCode" };

export async function readerLogin(_: LoginState, fd: FormData): Promise<LoginState> {
  const locale = localeOf(fd);
  const site = await siteBySlug(fd.get("slug"));
  if (!site) return { step: "email", error: "unavailable" };
  const email = normEmail(fd.get("email"));
  if (fd.get("step") === "restart") return { step: "email", email: email ?? undefined };
  if (!email) return { step: "email", error: "invalidEmail" };
  if (fd.get("step") !== "code") {
    const r = await sendReaderCode(site, email, locale);
    return r === "sent" ? { step: "code", email } : { step: "email", email, error: r === "too_many" ? "tooMany" : "unavailable" };
  }
  const code = fd.get("code");
  const id = await checkCode(site, email, typeof code === "string" ? code.replace(/\s/g, "") : null);
  if (!id) return { step: "code", email, error: "badCode" };
  await openReaderSession(site.tenantId, id);
  recordLater(site.tenantId, id, { type: "login" });
  redirect((await readerUrls(site, locale)).account);
}

export async function readerLogout(fd: FormData) {
  const site = await siteBySlug(fd.get("slug"));
  if (!site) return;
  await closeReaderSession(site.tenantId);
  redirect((await readerUrls(site, localeOf(fd))).account);
}

/** Contexte commun : marque, lecteur connecté et abonnement visé, qui doit figurer dans ceux du lecteur. */
async function target(fd: FormData) {
  const locale = localeOf(fd);
  const site = await siteBySlug(fd.get("slug"));
  if (!site) return null;
  const urls = await readerUrls(site, locale);
  const reader = await currentReader(site.tenantId);
  if (!reader) redirect(urls.account); // session expirée : retour à la connexion
  try {
    const { account, subs } = await loadAccount(site, reader);
    const sub = subs.find((s) => s.id === fd.get("sub") && s.state !== "ended");
    if (sub?.provider === "mollie") return { locale, site, urls, reader, account: null, sub };
    return account && sub ? { locale, site, urls, reader, account, sub } : null;
  } catch (e) {
    console.error("reader account: stripe read failed", e instanceof Error ? e.name : "unknown");
    redirect(`${urls.account}?n=error`);
  }
}

export async function changeCard(fd: FormData) {
  const c = await target(fd);
  if (!c) return;
  let url: string | null = null;
  if (c.account === null) {
    let to: string;
    try {
      // `null` : un paiement est déjà en route, un second ferait payer deux fois
      to = (await changeMethod(c.site.tenantId, c.sub.id, c.locale, c.urls.absolute)) ?? `${c.urls.account}?n=cardWaiting`;
    } catch (e) {
      console.error("reader method: mollie failed", e instanceof Error ? e.message : "unknown");
      to = `${c.urls.account}?n=error`;
    }
    redirect(to);
  }
  try {
    const session = await stripe().checkout.sessions.create(
      {
        mode: "setup",
        customer: c.sub.customerId,
        currency: c.sub.currency,
        locale: c.locale,
        success_url: `${c.urls.absolute}?card={CHECKOUT_SESSION_ID}`,
        cancel_url: c.urls.absolute,
        metadata: { klubo_tenant_id: c.site.tenantId, klubo_subscription_id: c.sub.id },
      },
      { stripeAccount: c.account },
    );
    url = session.url;
  } catch (e) {
    console.error("reader card: session failed", e instanceof Error ? e.name : "unknown");
  }
  redirect(url ?? `${c.urls.account}?n=error`);
}

/** Décision du lecteur sur un abonnement payé par Mollie. Faux si elle n'a pas pu être enregistrée. */
async function setMollie(c: { site: Site; sub: { id: string } }, wanted: "cancelled" | "active") {
  const { data, error } = await adminClient().rpc("mollie_set", { p_tenant: c.site.tenantId, p_sub: c.sub.id, p_wanted: wanted } as never);
  if (error) throw new Error(error.message);
  if (!data) throw new Error("ended");
}

async function log(c: { site: Site; reader: Reader }, action: string) {
  await adminClient().from("audit_log").insert({ tenant_id: c.site.tenantId, action, target: c.reader.id } as never);
}

export async function cancelSubscription(fd: FormData) {
  const c = await target(fd);
  if (!c) return;
  if (c.sub.state === "ending") redirect(c.urls.account);
  let until: number | null = null;
  try {
    const opt = { stripeAccount: c.account ?? undefined };
    // Période déjà payée : l'accès continue jusqu'à son terme. Accès déjà coupé pour impayé : arrêt immédiat.
    if (c.account === null) {
      await setMollie(c, "cancelled");
      until = c.sub.unpaid ? null : c.sub.until;
    } else if (c.sub.unpaid) await stripe().subscriptions.cancel(c.sub.id, {}, opt);
    else {
      await releaseSchedule(c.account, c.sub); // un changement de formule programmé est abandonné
      await stripe().subscriptions.update(c.sub.id, { cancel_at_period_end: true }, opt);
      until = c.sub.until;
    }
  } catch (e) {
    console.error("reader cancel failed", e instanceof Error ? e.name : "unknown");
    redirect(`${c.urls.account}?n=error`);
  }
  // Mise à jour immédiate ; le webhook Stripe confirmera.
  if (c.account !== null && !c.sub.unpaid) await adminClient().from("subscribers").update({ cancel_at_period_end: true } as never).eq("tenant_id", c.site.tenantId).eq("stripe_subscription_id", c.sub.id);
  await log(c, "subscriber.self_cancel");
  const mailed = await sendCancelEmail(c, until);
  redirect(`${c.urls.account}?n=${mailed ? "cancelled" : "cancelledNoMail"}`);
}

export async function resumeSubscription(fd: FormData) {
  const c = await target(fd);
  if (!c) return;
  if (!c.sub.resumable) redirect(c.urls.account);
  try {
    if (c.account === null) await setMollie(c, "active");
    else await stripe().subscriptions.update(c.sub.id, { cancel_at_period_end: false }, { stripeAccount: c.account });
  } catch (e) {
    console.error("reader resume failed", e instanceof Error ? e.name : "unknown");
    redirect(`${c.urls.account}?n=error`);
  }
  if (c.account !== null) await adminClient().from("subscribers").update({ cancel_at_period_end: false } as never).eq("tenant_id", c.site.tenantId).eq("stripe_subscription_id", c.sub.id);
  await log(c, "subscriber.self_resume");
  redirect(`${c.urls.account}?n=resumed`);
}

/** Change de formule. Le lecteur a vu un récapitulatif : si le montant n'est plus le même, on le lui remontre avant de débiter. */
export async function switchPlan(fd: FormData) {
  const c = await target(fd);
  if (!c) return;
  const recap = `${c.urls.account}?switch=${encodeURIComponent(c.sub.id)}&n=review`;
  const shown = Number(fd.get("amount"));
  const at = Number(fd.get("at"));
  const now = Math.floor(Date.now() / 1000);
  let to: string;
  try {
    const offer = await nextOffer(c.site, c.sub);
    if (!offer || offer.id !== fd.get("offer")) to = c.urls.account; // déjà changé, ou formule retirée
    else if (c.account === null) {
      // Mollie : la nouvelle formule commence à la prochaine échéance, rien n'est débité aujourd'hui
      if (offer.price_cents !== shown) to = recap;
      else {
        const { data, error } = await adminClient().from("mollie_subscriptions").update({ next_offer_id: offer.id, next_period: offer.kind, next_cents: offer.price_cents } as never)
          .eq("id", c.sub.id).eq("tenant_id", c.site.tenantId).eq("status", "active").eq("cancel_at_end", false).is("next_cents", null).select("id");
        if (error) throw new Error(error.message);
        if (data?.length) {
          await log(c, "subscriber.self_switch");
          await sendSwitchEmail(c, offer.price_cents, null, offer.kind);
        }
        to = `${c.urls.account}?n=switchPlanned`;
      }
    } else if (offer.kind === "month") {
      if (offer.price_cents !== shown) to = recap;
      else {
        await planMonthly(c.account, c.sub, offer);
        await log(c, "subscriber.self_switch");
        await sendSwitchEmail(c, offer.price_cents, null);
        to = `${c.urls.account}?n=switchedMonth`;
      }
    } else if (!Number.isInteger(at) || at > now || at < now - 1800) to = recap;
    else {
      const { price, amountCents } = await previewYearly(c.account, c.sub, offer, at);
      if (amountCents !== shown) to = recap;
      else {
        const { payUrl } = await switchToYearly(c.account, c.sub, price, at);
        if (!payUrl) {
          await log(c, "subscriber.self_switch");
          await sendSwitchEmail(c, offer.price_cents, amountCents);
        }
        to = payUrl ?? `${c.urls.account}?n=switchedYear`;
      }
    }
  } catch (e) {
    console.error("reader switch failed", e instanceof Error ? e.name : "unknown");
    to = `${c.urls.account}?n=error`;
  }
  redirect(to);
}

/** Annule un changement de formule programmé : la formule en cours continue. */
export async function keepPlan(fd: FormData) {
  const c = await target(fd);
  if (!c) return;
  if (c.sub.plannedCents === null) redirect(c.urls.account);
  try {
    if (c.account === null) {
      const { error } = await adminClient().from("mollie_subscriptions").update({ next_offer_id: null, next_period: null, next_cents: null } as never).eq("id", c.sub.id).eq("tenant_id", c.site.tenantId);
      if (error) throw new Error(error.message);
    } else await releaseSchedule(c.account, c.sub);
  } catch (e) {
    console.error("reader keep plan failed", e instanceof Error ? e.name : "unknown");
    redirect(`${c.urls.account}?n=error`);
  }
  await log(c, "subscriber.self_switch_undone");
  redirect(`${c.urls.account}?n=resumed`);
}

type MailContext = { site: Site; reader: Reader; locale: Locale; urls: { absolute: string } };
const dayIn = (l: Locale) => new Intl.DateTimeFormat(intlLocale[l], { dateStyle: "long", timeZone: "Europe/Paris" });

/** Confirmation écrite de la résiliation, avec la date de fin. */
async function sendCancelEmail(c: MailContext, until: number | null): Promise<boolean> {
  const t = await getTranslations({ locale: c.locale, namespace: "mail" });
  const fmt = dayIn(c.locale);
  const brand = c.site.name;
  return sendReaderEmail(c, t("cancelled.subject", { brand }), t("cancelled.title"), [
    t("cancelled.body", { brand, date: fmt.format(new Date()) }),
    until ? t("cancelled.until", { date: fmt.format(new Date(until * 1000)) }) : t("cancelled.now"),
  ]);
}

/** Confirmation écrite du changement de formule. `paid` : montant débité pour l'annuel ; sinon changement à venir, vers `to`. */
async function sendSwitchEmail(c: MailContext & { sub: { until: number | null } }, priceCents: number, paid: number | null, to: "month" | "year" = "month") {
  const t = await getTranslations({ locale: c.locale, namespace: "mail" });
  const brand = c.site.name;
  const money = (cents: number) => new Intl.NumberFormat(intlLocale[c.locale], { style: "currency", currency: "EUR" }).format(cents / 100);
  const date = dayIn(c.locale).format(paid === null && c.sub.until ? new Date(c.sub.until * 1000) : new Date());
  await sendReaderEmail(c, t("switched.subject", { brand }), t("switched.title"), [
    paid === null ? t(to === "year" ? "switched.yearLater" : "switched.month", { brand, date, price: money(priceCents) }) : t("switched.year", { brand, date, amount: money(paid), price: money(priceCents) }),
  ]);
}

/** Email aux couleurs du client. Un échec d'envoi n'annule pas l'action du lecteur. */
async function sendReaderEmail(c: MailContext, subject: string, title: string, paragraphs: string[]): Promise<boolean> {
  if (!emailConfigured() || c.reader.email.endsWith("@example.com")) return false;
  try {
    const { data } = await adminClient().from("brand_settings").select("primary_color, logo_path").eq("tenant_id", c.site.tenantId).maybeSingle();
    const b = data as { primary_color: string; logo_path: string | null } | null;
    const t = await getTranslations({ locale: c.locale, namespace: "mail" });
    const brand = c.site.name;
    const cta = { label: t("cancelled.cta"), url: c.urls.absolute };
    const footer = t("footer", { brand });
    await sendEmail({
      to: c.reader.email,
      fromName: brand,
      subject,
      text: [title, "", ...paragraphs, "", `${cta.label} : ${cta.url}`, "", footer].join("\n"),
      html: brandEmailHtml({ brand, logo: logoUrl(env().NEXT_PUBLIC_SUPABASE_URL, b?.logo_path ?? null), color: b?.primary_color && HEX.test(b.primary_color) ? b.primary_color : BRAND_DEFAULT.primary_color, title, paragraphs, cta, footer }),
    });
    return true;
  } catch (e) {
    console.error("reader email failed", e instanceof Error ? e.message : "unknown");
    return false;
  }
}
