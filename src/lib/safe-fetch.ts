import http from "node:http";
import https from "node:https";
import dns from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { createBrotliDecompress, createGunzip } from "node:zlib";
import type { Readable } from "node:stream";

// Lecture d'une page dont l'adresse est saisie par un client. Le serveur ne doit jamais servir de passerelle vers un
// réseau interne : l'adresse IP est vérifiée, puis la connexion se fait sur CETTE adresse (un second DNS ne peut pas la changer),
// et tout est refait à chaque redirection.
export type FetchIssue = "badUrl" | "notFound" | "refused" | "timeout" | "notPage" | "tooBig";
export class FetchError extends Error {
  issue: FetchIssue;
  constructor(issue: FetchIssue) {
    super(issue);
    this.issue = issue;
  }
}

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 4;
// On se présente pour ce qu'on est : un site qui refuse les robots a le droit de refuser.
const AGENT = "Mozilla/5.0 (compatible; KluboPreview/1.0)";

// IPv4 seulement : tout ce qui n'est pas une adresse publique ordinaire est refusé.
const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits);
export const isPublicIp = (ip: string) => isIP(ip) === 4 && !blocked.check(ip);

/** Adresse saisie → URL http(s) d'un nom de domaine public, ou null. */
export function parseSite(raw: unknown): URL | null {
  const s = String(raw ?? "").trim();
  if (!s || s.length > 1000) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  // new URL normalise les écritures détournées (0x7f.1, 2130706433…) : isIP les voit toutes.
  const h = u.hostname.replace(/\.$/, "");
  if (!/^https?:$/.test(u.protocol) || u.port || u.username || u.password) return null;
  if (isIP(h) || h.startsWith("[") || !/\.[a-z][a-z0-9-]+$/i.test(h) || /\.(local|internal|localhost|lan|home|corp|test|example|invalid|onion|arpa)$/i.test(h)) return null;
  u.hash = "";
  return u;
}

async function publicAddress(host: string): Promise<string> {
  let found: { address: string }[];
  try {
    found = await dns.lookup(host, { family: 4, all: true });
  } catch {
    throw new FetchError("notFound");
  }
  // Une seule adresse interne dans la réponse suffit à refuser tout le domaine.
  if (!found.length || !found.every((a) => isPublicIp(a.address))) throw new FetchError("badUrl");
  return found[0].address;
}

function request(u: URL, address: string, signal: AbortSignal): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(
      {
        host: address,
        servername: u.hostname,
        path: u.pathname + u.search,
        method: "GET",
        agent: false,
        signal,
        maxHeaderSize: 64 * 1024,
        headers: { Host: u.host, "User-Agent": AGENT, Accept: "text/html,application/xhtml+xml,application/rss+xml,application/xml;q=0.8", "Accept-Encoding": "gzip, br", "Accept-Language": "fr,en;q=0.8" },
      },
      resolve,
    );
    req.on("error", reject);
    req.end();
  });
}

async function readText(res: http.IncomingMessage): Promise<string> {
  const enc = (res.headers["content-encoding"] ?? "").toLowerCase();
  let body: Readable = res;
  if (enc === "gzip" || enc === "x-gzip" || enc === "br") {
    const unzip = enc === "br" ? createBrotliDecompress() : createGunzip();
    res.on("error", (e) => unzip.destroy(e));
    body = res.pipe(unzip);
  } else if (enc && enc !== "identity") throw new FetchError("notPage");
  const chunks: Buffer[] = [];
  let size = 0;
  // La taille est comptée APRÈS décompression : une « bombe » s'arrête à 3 Mo.
  for await (const c of body) {
    size += (c as Buffer).length;
    if (size > MAX_BYTES) throw new FetchError("tooBig");
    chunks.push(c as Buffer);
  }
  const buf = Buffer.concat(chunks);
  const charset = /charset=["']?([\w-]+)/i.exec(res.headers["content-type"] ?? "")?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(buf.subarray(0, 4096).toString("latin1"))?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(buf);
  } catch {
    return new TextDecoder().decode(buf);
  }
}

export async function fetchPage(start: URL, signal: AbortSignal, types = /^(text\/html|application\/xhtml\+xml)/i): Promise<{ url: URL; text: string }> {
  let url = start;
  for (let hop = 0; ; hop++) {
    let res: http.IncomingMessage | undefined;
    try {
      const address = await publicAddress(url.hostname);
      signal.throwIfAborted();
      res = await request(url, address, signal);
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        if (hop >= MAX_REDIRECTS) throw new FetchError("refused");
        const next = URL.canParse(res.headers.location, url.href) ? parseSite(new URL(res.headers.location, url).href) : null;
        if (!next) throw new FetchError("badUrl");
        url = next;
        continue;
      }
      if (status !== 200) throw new FetchError(status === 404 || status === 410 ? "notFound" : "refused");
      if (!types.test(res.headers["content-type"] ?? "")) throw new FetchError("notPage");
      return { url, text: await readText(res) };
    } catch (e) {
      if (e instanceof FetchError) throw e;
      throw new FetchError(signal.aborted ? "timeout" : "refused");
    } finally {
      res?.destroy();
    }
  }
}
