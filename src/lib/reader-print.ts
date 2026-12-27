import "server-only";
import type { AddressReason, AddressStatus } from "@/lib/address";
import { hasOption } from "@/lib/options";
import { parisDay } from "@/lib/options-rules";
import type { Copy } from "@/lib/print-rules";
import { adminClient } from "@/lib/supabase/admin";

export type ReaderAddress = {
  recipient: string | null; line1: string; line2: string | null; postcode: string; city: string; country: string;
  status: AddressStatus; reason: AddressReason | null; std_line1: string | null; std_postcode: string | null; std_city: string | null;
};
export type ReaderPrintData = { name: string; address: ReaderAddress | null; pause: { from: string; until: string } | null; copies: Copy[] };

/** Partie papier de l'espace abonné, ou null : option fermée, abonnement arrêté ou formule sans papier. */
export async function loadPrint(tenantId: string, subscriberId: string): Promise<ReaderPrintData | null> {
  if (!(await hasOption(tenantId, "print"))) return null;
  const db = adminClient();
  const [sub, address, lines] = await Promise.all([
    db.from("subscribers").select("first_name, last_name, print_pause_from, print_pause_until, offers!inner(print)").eq("id", subscriberId).eq("tenant_id", tenantId).eq("status", "active").is("anonymized_at", null).eq("offers.print", true).maybeSingle(),
    db.from("subscriber_addresses").select("recipient, line1, line2, postcode, city, country, status, reason, std_line1, std_postcode, std_city").eq("subscriber_id", subscriberId).eq("tenant_id", tenantId).maybeSingle(),
    db.from("mailing_lines").select("id, returned_at, reported_at, resent, sector_id, mailings!inner(title, ship_on)").eq("subscriber_id", subscriberId).eq("tenant_id", tenantId).order("mailings(ship_on)", { ascending: false }).limit(3),
  ]);
  const failed = sub.error ?? address.error ?? lines.error;
  if (failed) throw new Error(`reader print: ${failed.code}`);
  const s = sub.data as { first_name: string | null; last_name: string | null; print_pause_from: string | null; print_pause_until: string | null } | null;
  if (!s) return null;
  type Line = Omit<Copy, "title" | "ship_on" | "carried"> & { sector_id: string | null; mailings: { title: string; ship_on: string } };
  return {
    name: [s.first_name, s.last_name].filter(Boolean).join(" "),
    address: address.data as ReaderAddress | null,
    pause: s.print_pause_from && s.print_pause_until && s.print_pause_until >= parisDay() ? { from: s.print_pause_from, until: s.print_pause_until } : null,
    copies: (lines.data as unknown as Line[]).map(({ mailings, sector_id, ...l }) => ({ ...l, ...mailings, carried: sector_id !== null })),
  };
}
