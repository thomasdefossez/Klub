import "server-only";

// Domaines clients sur le projet Vercel de Klubo (API REST Vercel). Le jeton reste côté serveur.
// Identifiants du projet : non secrets, surchargés par variables d'environnement si besoin.
const PROJECT = process.env.KLUBO_VERCEL_PROJECT_ID || "prj_DH1nmNixnIsBANkwWGiCEbuDP56S";
const TEAM = process.env.KLUBO_VERCEL_TEAM_ID || "team_hVWOJtNSEQwN4PIeJDdoSdlk";
const API = "https://api.vercel.com";

export const domainsConfigured = () => (process.env.VERCEL_TOKEN ?? "").length >= 20;

export type DnsRecord = { type: "CNAME" | "A" | "TXT"; name: string; value: string };
export type DomainStatus = { verified: boolean; dnsOk: boolean; records: DnsRecord[] };
export class VercelError extends Error {
  constructor(public status: number, public code: string) {
    super(`vercel ${status} ${code}`);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${API}${path}${sep}teamId=${TEAM}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.VERCEL_TOKEN}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as { error?: { code?: string } } & T;
  if (!res.ok) throw new VercelError(res.status, json?.error?.code ?? "unknown");
  return json;
}

type ProjectDomain = { name: string; apexName: string; verified: boolean; verification?: { type: string; domain: string; value: string }[] };
type DomainConfig = { misconfigured: boolean; recommendedCNAME?: { rank: number; value: string }[]; recommendedIPv4?: { rank: number; value: string[] }[] };

export async function addDomain(hostname: string) {
  try {
    await call("POST", `/v10/projects/${PROJECT}/domains`, { name: hostname });
  } catch (e) {
    // Déjà sur le projet : on continue (la base garantit qu'il n'appartient pas à un autre client)
    if (!(e instanceof VercelError && e.status === 409)) throw e;
  }
}

export async function removeDomain(hostname: string) {
  try {
    await call("DELETE", `/v9/projects/${PROJECT}/domains/${encodeURIComponent(hostname)}`);
  } catch (e) {
    if (!(e instanceof VercelError && e.status === 404)) throw e;
  }
}

// État courant + enregistrements DNS à afficher au client. Tente la vérification si elle manque.
export async function domainStatus(hostname: string): Promise<DomainStatus> {
  const h = encodeURIComponent(hostname);
  let d = await call<ProjectDomain>("GET", `/v9/projects/${PROJECT}/domains/${h}`);
  if (!d.verified) {
    try {
      d = { ...d, ...(await call<ProjectDomain>("POST", `/v9/projects/${PROJECT}/domains/${h}/verify`)) };
    } catch {
      /* challenge pas encore en place : on garde l'état actuel */
    }
  }
  const cfg = await call<DomainConfig>("GET", `/v6/domains/${h}/config?projectIdOrName=${PROJECT}`);
  const apex = d.name === d.apexName;
  const sub = apex ? "@" : d.name.slice(0, -(d.apexName.length + 1));
  const records: DnsRecord[] = [];
  if (apex) {
    const ip = cfg.recommendedIPv4?.find((r) => r.rank === 1)?.value?.[0] ?? "76.76.21.21";
    records.push({ type: "A", name: "@", value: ip });
  } else {
    const cname = cfg.recommendedCNAME?.find((r) => r.rank === 1)?.value ?? "cname.vercel-dns.com";
    records.push({ type: "CNAME", name: sub, value: cname.replace(/\.$/, "") });
  }
  if (!d.verified) {
    for (const v of d.verification ?? []) {
      if (v.type === "TXT") records.push({ type: "TXT", name: v.domain.endsWith(d.apexName) ? v.domain.slice(0, -(d.apexName.length + 1)) || "@" : v.domain, value: v.value });
    }
  }
  return { verified: !!d.verified, dnsOk: !cfg.misconfigured, records };
}
