import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { AddressForm, ConfirmAddress } from "@/components/AddressForm";
import { postalLine, type AddressReason, type AddressStatus } from "@/lib/address";
import { ServedBy } from "@/components/DeliveryForms";
import { canDeliver, getCarriers } from "@/lib/delivery";
import { hasOption } from "@/lib/options";
import { createClient } from "@/lib/supabase/server";

export type AddressRow = {
  recipient: string | null; line1: string; line2: string | null; postcode: string; city: string; country: string;
  status: AddressStatus; reason: AddressReason | null;
  std_line1: string | null; std_postcode: string | null; std_city: string | null; insee: string | null;
};

const TAG: Record<AddressStatus, string> = { ok: "active", review: "pending", not_found: "failed", unchecked: "" };

/** Porteur ou poste, avec l'option Portage. Rien si l'abonné n'a pas le papier. */
async function Delivery({ subscriberId, tenantId, locale }: { subscriberId: string; tenantId: string; locale: Locale }) {
  const supabase = await createClient();
  const [open, t, all, { data, error }, offer] = await Promise.all([canDeliver(tenantId, "manager"), getTranslations({ locale, namespace: "delivery" }), getCarriers(tenantId), supabase.rpc("delivery_of", { p_subscriber: subscriberId }).maybeSingle(),
    supabase.from("subscribers").select("offers(print_by)").eq("id", subscriberId).eq("tenant_id", tenantId).maybeSingle()]);
  if (!open) return null;
  if (offer.error) throw new Error(`delivery offer: ${offer.error.code}`);
  if (error) throw new Error(`delivery of: ${error.code}`);
  const by = (offer.data?.offers as unknown as { print_by: string } | null)?.print_by;
  const found = data as { carrier_id: string | null; manual: boolean } | null;
  // Offre portée seulement, et aucun porteur ne passe : mis de côté à l'envoi
  const d = found && { ...found, away: by === "carrier" && !found.manual && !found.carrier_id };
  const carriers = all.filter((c) => c.active);
  if (!d || !carriers.length) return null;
  const value = !d.manual ? "auto" : d.carrier_id ?? "post";
  const now = d.carrier_id ? carriers.find((c) => c.id === d.carrier_id)?.name ?? "" : d.away ? t("nobody") : t("post");
  return <ServedBy key={value} subscriber={subscriberId} value={value} auto={d.manual ? t("auto") : t("autoNow", { name: now })} carriers={carriers.map(({ id, name }) => ({ id, name }))} />;
}

// Adresse postale d'un abonné : saisie, version normalisée, distribuable ou non. Rien sans l'option « Envois papier ».
export async function AddressCard({ subscriberId, tenantId, locale, edit, name }: { subscriberId: string; tenantId: string; locale: Locale; edit: boolean; /** prénom et nom, utilisés sur l'enveloppe à défaut d'un autre destinataire */ name: string }) {
  const supabase = await createClient();
  const [open, t, { data }] = await Promise.all([
    hasOption(tenantId, "print"),
    getTranslations({ locale, namespace: "addr" }),
    supabase.from("subscriber_addresses")
      .select("recipient, line1, line2, postcode, city, country, status, reason, std_line1, std_postcode, std_city, insee")
      .eq("subscriber_id", subscriberId).eq("tenant_id", tenantId).maybeSingle(),
  ]);
  if (!open) return null;
  const a = data as AddressRow | null;
  const country = a && a.country !== "FR" ? new Intl.DisplayNames([locale], { type: "region" }).of(a.country) : null;
  // Sans proposition de la base, une adresse confirmée à la main est présentée telle que saisie
  const std = a?.std_line1 ? { l1: a.std_line1, l3: `${a.std_postcode} ${a.std_city}` }
    : a?.status === "ok" ? { l1: postalLine(a.line1), l3: `${a.postcode} ${postalLine(a.city)}` } : null;
  const why = a && (a.status === "not_found" ? t("why.not_found") : a.reason ? t(`why.${a.reason}`) : t("why.ok"));
  return (
    <section className="box" id="address">
      <div className="row between">
        <h2>{t("title")}</h2>
        {a && <span className={`tag ${TAG[a.status]}`}>{t(`status.${a.status}`)}</span>}
      </div>
      {a ? (
        <>
          <div className="addr">
            <div className="addr-in">
              <span className="s">{t("entered")}</span>
              <span>{a.recipient && <>{a.recipient}<br /></>}{a.line1}{a.line2 && <><br />{a.line2}</>}<br />{a.postcode} {a.city}{country && <><br />{country}</>}</span>
            </div>
            {std && (
              <div className={`addr-std ${a.status}`}>
                <span className="s">{a.status === "ok" ? t("standard") : t("proposal")}</span>
                <b>{a.line2 && <>{postalLine(a.line2)}<br /></>}{std.l1}<br />{std.l3}{country && <><br />{postalLine(country)}</>}</b>
              </div>
            )}
          </div>
          <p className="note" style={{ margin: 0 }}>{why}{a.insee && a.reason !== "manual" && <> · {t("detail", { insee: a.insee })}</>}</p>
          {edit && a.status !== "ok" && <ConfirmAddress id={subscriberId} proposal={!!a.std_line1} />}
        </>
      ) : <p className="note" style={{ margin: 0 }}>{t("empty")}</p>}
      {/* La clé remet le formulaire à zéro après chaque enregistrement */}
      {edit && <AddressForm key={a ? JSON.stringify(a) : "new"} id={subscriberId} address={a} name={name} />}
      {edit && a && <Delivery subscriberId={subscriberId} tenantId={tenantId} locale={locale} />}
    </section>
  );
}
