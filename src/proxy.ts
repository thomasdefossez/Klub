import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { defaultLocale, isLocale, type Locale } from "@/i18n/routing";

// 1. Langue dans l'URL (/en/..., /fr/...)  2. Session Supabase rafraîchie  3. CSP avec nonce  4. Pages privées
// La vérification d'accès réelle est refaite côté serveur (src/lib/dal.ts) et par la RLS : ce proxy n'est qu'un premier filtre.

function pickLocale(req: NextRequest): Locale {
  const c = req.cookies.get("NEXT_LOCALE")?.value;
  if (isLocale(c)) return c;
  const accept = req.headers.get("accept-language") ?? "";
  for (const part of accept.split(",")) {
    const code = part.trim().slice(0, 2).toLowerCase();
    if (isLocale(code)) return code;
  }
  return defaultLocale;
}

// tiles : le fond de carte des tournées (IGN). Sur tout Klubo, car la politique de la première page vaut pour la navigation qui suit.
function csp(nonce: string, supabaseUrl: string, tiles = "") {
  const dev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data: ${supabaseUrl}${tiles}`,
    "font-src 'self'",
    `connect-src 'self' ${supabaseUrl}${tiles}`,
    "worker-src 'self'", // dessin de la carte des tournées
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://accounts.google.com " + supabaseUrl,
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ].join("; ");
}

// Domaines clients (abonnement.lemedia.fr) : résolus via une fonction publique qui ne renvoie que l'identifiant de la page.
// Petit cache mémoire pour ne pas interroger la base à chaque requête.
const domainCache = new Map<string, { slug: string | null; at: number }>();
async function slugForHost(host: string): Promise<string | null> {
  const hit = domainCache.get(host);
  if (hit && Date.now() - hit.at < 60_000) return hit.slug;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  let slug: string | null = null;
  try {
    const res = await fetch(`${url}/rest/v1/rpc/domain_slug`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ h: host }),
      cache: "no-store",
    });
    const v = res.ok ? await res.json() : null;
    slug = typeof v === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) ? v : null;
  } catch {
    slug = null;
  }
  domainCache.set(host, { slug, at: Date.now() });
  return slug;
}

function isPlatformHost(host: string) {
  const site = process.env.NEXT_PUBLIC_SITE_URL ? new URL(process.env.NEXT_PUBLIC_SITE_URL).host : "";
  return host === site || host.endsWith(".vercel.app") || host.startsWith("localhost") || host.startsWith("127.0.0.1");
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const first = pathname.split("/")[1];

  // Filet de sécurité : si Supabase renvoie le code sur la racine (redirection non autorisée), on le passe au callback.
  const code = request.nextUrl.searchParams.get("code");
  if (pathname === "/" && code) {
    const url = request.nextUrl.clone();
    url.pathname = "/auth/callback";
    url.search = new URLSearchParams({ code, next: `/${pickLocale(request)}/onboarding` }).toString();
    return NextResponse.redirect(url);
  }

  // Domaine d'un client : on sert uniquement sa page d'abonnement, à la racine, et l'espace abonné.
  const host = (request.headers.get("host") ?? "").toLowerCase().replace(/:\d+$/, "");
  if (host && !isPlatformHost(host)) {
    const slug = await slugForHost(host);
    if (!slug) return new NextResponse("Not found", { status: 404 });
    const parts = pathname.split("/").filter(Boolean);
    const loc = isLocale(parts[0]) ? parts[0] : pickLocale(request);
    const isRoot = parts.length === 0 || (parts.length === 1 && isLocale(parts[0]));
    const isPage = parts.length === 3 && isLocale(parts[0]) && parts[1] === "s" && parts[2] === slug;
    // Espace abonné : /account, /fr/account (ou l'adresse interne complète)
    const last = parts[parts.length - 1] === "account";
    const isAccount = last && (parts.length === 1 || (parts.length === 2 && isLocale(parts[0])) || (parts.length === 4 && isLocale(parts[0]) && parts[1] === "s" && parts[2] === slug));
    if (!isRoot && !isPage && !isAccount) {
      const url = request.nextUrl.clone();
      url.pathname = "/";
      url.search = "";
      return NextResponse.redirect(url);
    }
    const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
    const policy = csp(nonce, process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
    const h = new Headers(request.headers);
    h.set("x-nonce", nonce);
    h.set("Content-Security-Policy", policy);
    h.set("X-NEXT-INTL-LOCALE", loc);
    const url = request.nextUrl.clone();
    url.pathname = `/${loc}/s/${slug}${isAccount ? "/account" : ""}`;
    const res = NextResponse.rewrite(url, { request: { headers: h } });
    res.headers.set("Content-Security-Policy", policy);
    return res;
  }

  // API (webhooks signés, retours Stripe) et adresses normalisées des assistants : pas de langue, pas de CSP HTML, pas de session.
  if (pathname.startsWith("/api/") || pathname.startsWith("/.well-known/")) return NextResponse.next();

  if (!isLocale(first) && !pathname.startsWith("/auth/")) {
    const url = request.nextUrl.clone();
    url.pathname = `/${pickLocale(request)}${pathname === "/" ? "" : pathname}`;
    url.search = search;
    return NextResponse.redirect(url);
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = csp(nonce, supabaseUrl, " https://data.geopf.fr");
  const buildHeaders = () => {
    const h = new Headers(request.headers);
    h.set("x-nonce", nonce);
    h.set("Content-Security-Policy", policy);
    if (isLocale(first)) h.set("X-NEXT-INTL-LOCALE", first);
    return h;
  };

  let response = NextResponse.next({ request: { headers: buildHeaders() } });
  let userId: string | null = null;

  if (supabaseUrl && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
    const supabase = createServerClient(supabaseUrl, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request: { headers: buildHeaders() } });
          list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    });
    const { data } = await supabase.auth.getClaims();
    userId = (data?.claims?.sub as string | undefined) ?? null;
  }

  const section = pathname.split("/")[2];
  if (isLocale(first) && (section === "app" || section === "admin" || section === "admin-code" || section === "onboarding" || section === "reader" || section === "reset") && !userId) {
    const url = request.nextUrl.clone();
    url.pathname = section === "reset" ? `/${first}/forgot` : `/${first}/login`;
    url.search = "";
    return NextResponse.redirect(url);
  }

  response.headers.set("Content-Security-Policy", policy);
  if (isLocale(first)) {
    response.cookies.set("NEXT_LOCALE", first, { path: "/", sameSite: "lax", secure: true, httpOnly: true, maxAge: 60 * 60 * 24 * 365 });
  }
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico|robots.txt|paywall.js).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
