"use server";
import { redirect } from "next/navigation";
import { defaultLocale, isLocale, type Locale } from "@/i18n/routing";
import { recordLater } from "@/lib/activity";
import { adminClient } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { checkCode, normEmail, type Site } from "@/lib/paywall";
import { sendReaderCode } from "@/lib/reader-code";
import { closeReaderSession, currentReader, loadAccount, openReaderSession, readerUrls, siteBySlug, type Reader } from "@/lib/reader-account";
import { nextOffer, planMonthly, previewYearly, releaseSchedule, switchToYearly } from "@/lib/reader-plan";
import { sendCancelEmail, sendSwitchEmail } from "@/lib/reader-mail";
import { decide, settleBalance, switchUrl } from "@/lib/paypal-billing";
import { changeMethod, setSubscription } from "@/lib/stancer-billing";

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
    if (sub && sub.provider !== "stripe") return { locale, site, urls, reader, account: null, sub };
    return account && sub ? { locale, site, urls, reader, account, sub } : null;
  } catch (e) {
    console.error("reader account: stripe read failed", e instanceof Error ? e.name : "unknown");
    redirect(`${urls.account}?n=error`);
  }
}

export async function changeCard(fd: FormData) {
  const c = await target(fd);
  if (!c) return;
  if (c.sub.provider === "stancer") {
    let to: string;
    try {
      // `null` : un paiement est déjà en route, un second ferait payer deux fois
      to = (await changeMethod(c.site.tenantId, c.sub.id, c.locale, c.urls.absolute)) ?? `${c.urls.account}?n=cardWaiting`;
    } catch (e) {
      console.error("reader card: stancer failed", e instanceof Error ? e.message : "unknown");
      to = `${c.urls.account}?n=error`;
    }
    redirect(to);
  }
  if (c.account === null) return; // payé par PayPal : ça se change chez PayPal
  let url: string | null = null;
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

/** Règle ce que PayPal n'a pas pu prélever, et rouvre l'accès. */
export async function settle(fd: FormData) {
  const c = await target(fd);
  if (!c) return;
  if (!c.sub.settle) redirect(c.urls.account);
  let n = "error";
  try {
    n = (await settleBalance(c.site.tenantId, c.sub.id)) ? "settled" : "refused";
  } catch (e) {
    console.error("reader settle failed", e instanceof Error ? e.message : "unknown");
  }
  redirect(`${c.urls.account}?n=${n}`);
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
    // Période déjà payée : l'accès continue jusqu'à son terme. Accès déjà coupé pour impayé : arrêt immédiat.
    if (c.sub.provider === "stancer") {
      const r = await setSubscription(c.site.tenantId, c.sub.id, "cancelled");
      until = r === "active" ? c.sub.until : null;
    } else if (c.account === null) {
      const r = await decide(c.site.tenantId, c.sub.id, "cancelled");
      until = r !== "ended" && r.cancelAtEnd ? c.sub.until : null;
    } else if (c.sub.unpaid) await stripe().subscriptions.cancel(c.sub.id, {}, { stripeAccount: c.account });
    else {
      await releaseSchedule(c.account, c.sub); // un changement de formule programmé est abandonné
      await stripe().subscriptions.update(c.sub.id, { cancel_at_period_end: true }, { stripeAccount: c.account });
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
    if (c.account === null) {
      if (c.sub.provider !== "stancer" || !(await setSubscription(c.site.tenantId, c.sub.id, "active"))) throw new Error("ended");
    } else await stripe().subscriptions.update(c.sub.id, { cancel_at_period_end: false }, { stripeAccount: c.account });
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
    else if (c.sub.provider === "stancer") {
      // La nouvelle formule commence à la prochaine échéance, rien n'est débité aujourd'hui
      if (offer.price_cents !== shown) to = recap;
      else {
        const { data, error } = await adminClient().from("stancer_subscriptions").update({ next_offer_id: offer.id, next_period: offer.kind, next_cents: offer.price_cents } as never)
          .eq("id", c.sub.id).eq("tenant_id", c.site.tenantId).eq("status", "active").eq("cancel_at_end", false).is("next_cents", null).select("id");
        if (error) throw new Error(error.message);
        if (data?.length) {
          await log(c, "subscriber.self_switch");
          await sendSwitchEmail(c, offer.price_cents, c.sub.until ? new Date(c.sub.until * 1000) : new Date(), { later: offer.kind });
        }
        to = `${c.urls.account}?n=switchPlanned`;
      }
    } else if (c.account === null) {
      // PayPal : le lecteur accepte la nouvelle formule chez PayPal, elle commence à la prochaine échéance
      to = offer.price_cents === shown ? await switchUrl(c.site.tenantId, c.sub.id, offer, c.locale, c.urls.absolute) : recap;
    } else if (offer.kind === "month") {
      if (offer.price_cents !== shown) to = recap;
      else {
        await planMonthly(c.account, c.sub, offer);
        await log(c, "subscriber.self_switch");
        await sendSwitchEmail(c, offer.price_cents, c.sub.until ? new Date(c.sub.until * 1000) : new Date(), "month");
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
          await sendSwitchEmail(c, offer.price_cents, new Date(), { paid: amountCents });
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
  if (!c || c.sub.provider === "paypal") return;
  if (c.sub.plannedCents === null) redirect(c.urls.account);
  try {
    if (c.account !== null) await releaseSchedule(c.account, c.sub);
    else {
      const { error } = await adminClient().from("stancer_subscriptions").update({ next_offer_id: null, next_period: null, next_cents: null } as never).eq("id", c.sub.id).eq("tenant_id", c.site.tenantId);
      if (error) throw new Error(error.message);
    }
  } catch (e) {
    console.error("reader keep plan failed", e instanceof Error ? e.name : "unknown");
    redirect(`${c.urls.account}?n=error`);
  }
  await log(c, "subscriber.self_switch_undone");
  redirect(`${c.urls.account}?n=resumed`);
}
