import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

// En-têtes de sécurité (INF-02). La Content-Security-Policy, qui a besoin d'un nonce par requête, est posée dans src/proxy.ts.
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(self)" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // L'aperçu du paywall est la seule réponse affichée dans un cadre, et seulement par Klubo (sa CSP le redit).
      { source: "/api/paywall/preview", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }, { key: "Referrer-Policy", value: "no-referrer" }] },
    ];
  },
  // Lus par le serveur pour construire l'aperçu : à embarquer avec la fonction.
  outputFileTracingIncludes: { "/api/paywall/preview": ["./public/paywall.js", "./src/preview/frame.js"] },
};

export default createNextIntlPlugin("./src/i18n/request.ts")(nextConfig);
