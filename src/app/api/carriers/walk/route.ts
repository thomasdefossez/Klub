import { getMembership } from "@/lib/dal";
import { canDeliver, getDepot, getMapStops } from "@/lib/delivery";
import { walk } from "@/lib/ign";
import type { Place } from "@/lib/tour";

export const maxDuration = 60;

// GET /api/carriers/walk?c=… : le trajet à pied de la tournée d'un porteur, pour la carte. Rien n'est gardé.
export async function GET(request: Request) {
  const m = await getMembership();
  if (!m || !(await canDeliver(m.tenant.id, m.role))) return new Response("Forbidden", { status: 403 });
  const carrier = new URL(request.url).searchParams.get("c");
  const [stops, depot] = await Promise.all([getMapStops(m.tenant.id), getDepot(m.tenant.id)]);
  const places = stops.filter((s) => s.carrier_id === carrier && s.lon !== null).map((s): Place => [s.lon!, s.lat!]);
  if (!places.length) return new Response("Not found", { status: 404 });
  return Response.json(await walk(depot ? [[depot.lon, depot.lat], ...places] : places), { headers: { "Cache-Control": "private, no-store" } });
}
