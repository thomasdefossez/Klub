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

function csp(nonce: string, supabaseUrl: string) {
  const dev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data: ${supabaseUrl}`,
    "font-src 'self'",
    `connect-src 'self' ${supabaseUrl}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://accounts.google.com " + supabaseUrl,
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ].join("; ");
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

  // API (webhooks signés, retours Stripe) : pas de langue, pas de CSP HTML, pas de session.
  if (pathname.startsWith("/api/")) return NextResponse.next();

  if (!isLocale(first) && !pathname.startsWith("/auth/")) {
    const url = request.nextUrl.clone();
    url.pathname = `/${pickLocale(request)}${pathname === "/" ? "" : pathname}`;
    url.search = search;
    return NextResponse.redirect(url);
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = csp(nonce, supabaseUrl);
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
  if (isLocale(first) && (section === "app" || section === "onboarding" || section === "reset") && !userId) {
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
      source: "/((?!_next/static|_next/image|favicon.ico|robots.txt).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
