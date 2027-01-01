// Assistant « Installer sur ton site » : étapes, progression et code à copier. Sans dépendance serveur (testé par npm test).
export const INSTALL_STEPS = ["site", "script", "server", "link", "cookies", "test"] as const;
export type InstallStep = (typeof INSTALL_STEPS)[number];
export const TECHS = ["php", "node", "other"] as const;
export type Tech = (typeof TECHS)[number];

/** Dernier appel reçu du site du média : par le script (navigateur), et par son serveur avec la clé en cours. */
export type InstallSeen = { script: string | null; server: string | null };

/** Ce que retient le navigateur : Klubo ne peut pas vérifier le lien ni le bandeau cookies, la personne le dit. */
export type Progress = { step: InstallStep; tech: Tech | null; link: boolean; cookies: boolean; closed: boolean };
export const START: Progress = { step: "site", tech: null, link: false, cookies: false, closed: false };

/** Relit la progression gardée. Un contenu abîmé ou ancien repart du début plutôt que de bloquer l'écran. */
export function readProgress(raw: string): Progress {
  try {
    const p = JSON.parse(raw) as Partial<Progress> | null;
    return {
      step: INSTALL_STEPS.find((s) => s === p?.step) ?? START.step,
      tech: TECHS.find((x) => x === p?.tech) ?? null,
      link: p?.link === true,
      cookies: p?.cookies === true,
      closed: p?.closed === true,
    };
  } catch {
    return START;
  }
}

/** Étapes faites. Le script et la protection, seulement quand Klubo a vu le site s'en servir. */
export const stepsDone = (p: Progress, seen: InstallSeen): Record<InstallStep, boolean> => ({
  site: p.tech !== null,
  script: !!seen.script,
  server: !!seen.server,
  link: p.link,
  cookies: p.cookies,
  test: p.closed,
});

/** Installé : le script et le serveur du média ont tous les deux appelé Klubo. */
export const isInstalled = (seen: InstallSeen) => !!seen.script && !!seen.server;

/** Un appel du serveur fait avec une clé remplacée depuis ne prouve plus rien. */
export const seenSince = (at: string | null, since: string | null) => (at && since && Date.parse(at) >= Date.parse(since) ? at : null);

export type InstallCode = { script: string; markup: string; account: string; consent: string; server: Record<Tech, string> };

export function installCode(o: { base: string; siteKey: string; locale: string; accountUrl: string; accountLabel: string }): InstallCode {
  const { base } = o;
  return {
    script: `<script src="${base}/paywall.js" data-site="${o.siteKey}" data-lang="${o.locale}" defer></script>`,
    markup: `<article data-klubo-locked>\n  …\n</article>`,
    account: `<a href="${o.accountUrl}">${o.accountLabel}</a>`,
    consent: `<script>\n  // kluboChoice(true) / kluboChoice(false)\n  function kluboChoice(ok) {\n    window.kluboConsent = ok;\n    if (window.Klubo) Klubo.consent(ok);\n  }\n</script>`,
    server: {
      other: `curl ${base}/api/paywall/access \\\n  -H "Authorization: Bearer $KLUBO_SECRET_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"token":"<cookie klubo_token>","visitor":"<cookie klubo_visitor>","page":"/politique/budget","referrer":"https://www.google.fr/"}'\n\n# → {"access":true,"status":"active","plan":"month","expires":"…"}\n# → {"access":true,"reason":"free","visitor":"…"}   (cookie klubo_visitor)\n# → {"access":false,"reason":"limit"}`,
      php: `<?php\n// Avant tout affichage : la fonction peut poser un cookie.\nfunction klubo_access(): bool {\n  $ch = curl_init('${base}/api/paywall/access');\n  curl_setopt_array($ch, [\n    CURLOPT_POST => true,\n    CURLOPT_RETURNTRANSFER => true,\n    CURLOPT_TIMEOUT => 3,\n    CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . getenv('KLUBO_SECRET_KEY'), 'Content-Type: application/json'],\n    CURLOPT_POSTFIELDS => json_encode([\n      'token' => $_COOKIE['klubo_token'] ?? '',\n      'visitor' => $_COOKIE['klubo_visitor'] ?? '',\n      'page' => $_SERVER['REQUEST_URI'],\n      'referrer' => $_SERVER['HTTP_REFERER'] ?? '',\n    ]),\n  ]);\n  $res = json_decode(curl_exec($ch) ?: '{}', true);\n  if (!empty($res['visitor'])) {\n    setcookie('klubo_visitor', $res['visitor'], ['expires' => time() + 31536000, 'path' => '/', 'secure' => true, 'samesite' => 'Lax']);\n  }\n  return !empty($res['access']);\n}\n// echo klubo_access() ? $article_complet : $chapeau;`,
      node: `async function kluboAccess(req, res) {\n  const r = await fetch("${base}/api/paywall/access", {\n    method: "POST",\n    headers: { Authorization: \`Bearer \${process.env.KLUBO_SECRET_KEY}\`, "Content-Type": "application/json" },\n    body: JSON.stringify({\n      token: req.cookies?.klubo_token,\n      visitor: req.cookies?.klubo_visitor,\n      page: req.originalUrl,\n      referrer: req.get("referer"),\n    }),\n    signal: AbortSignal.timeout(3000),\n  }).catch(() => null);\n  if (!r?.ok) return false;\n  const { access, visitor } = await r.json();\n  if (visitor) res.cookie("klubo_visitor", visitor, { maxAge: 31536000000, path: "/", secure: true, sameSite: "lax" });\n  return access === true;\n}\n// res.send((await kluboAccess(req, res)) ? article : intro);`,
    },
  };
}
