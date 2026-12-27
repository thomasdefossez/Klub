// Calculs de la page publique « Goodies & Tools ». Tout se fait dans le navigateur : rien n'est envoyé ni gardé.

/** Lit un nombre saisi à la main, avec virgule ou point, et séparateurs de milliers. NaN si ce n'est pas un nombre positif. */
export function parseAmount(raw: string): number {
  const s = raw.trim();
  if (!/^(\d+|[1-9]\d{0,2}([.,'’\s]\d{3})+)([.,]\d{1,2})?$/.test(s)) return NaN;
  const decimal = /[.,](\d{1,2})$/.exec(s);
  const whole = (decimal ? s.slice(0, decimal.index) : s).replace(/\D/g, "");
  return Number(`${whole}.${decimal?.[1] ?? 0}`);
}

const cents = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

export const PERIODS = { month: 1, quarter: 3, year: 12 } as const;
export type Period = keyof typeof PERIODS;

/** Les taux se composent d'un mois à l'autre : 5 % par mois font 46 % par an, pas 60 %. */
export function churn(start: number, lost: number, period: Period) {
  if (!(start > 0) || !(lost >= 0) || lost > start) return null;
  const rate = lost / start;
  const monthly = 1 - (1 - rate) ** (1 / PERIODS[period]);
  return { rate, retention: 1 - rate, yearly: 1 - (1 - monthly) ** 12, months: monthly > 0 ? 1 / monthly : null };
}

export function revenuePerThousand(reads: number, subs: number, ads: number) {
  if (!(reads > 0) || !(subs >= 0) || !(ads >= 0)) return null;
  const per = (v: number) => (v / reads) * 1000;
  return { total: per(subs + ads), subs: per(subs), ads: per(ads), lift: (subs + ads) * 0.1 * 12 };
}

// Tarifs publics de Stripe en euros, relevés le 24/12/2026 sur https://stripe.com/fr/pricing
export const STRIPE_RATES = {
  eea: { rate: 0.015, fixed: 0.25 },
  uk: { rate: 0.025, fixed: 0.25 },
  sepa: { rate: 0, fixed: 0.35 },
} as const;
export const STRIPE_BILLING = 0.007;
export type PayMethod = keyof typeof STRIPE_RATES;

export function stripeFees(price: number, method: PayMethod, billing: boolean) {
  if (!(price > 0)) return null;
  const { rate, fixed } = STRIPE_RATES[method];
  const fee = cents(cents(price * rate + fixed) + (billing ? cents(price * STRIPE_BILLING) : 0));
  return { fee, net: cents(price - fee), share: fee / price };
}

/** Changement de formule en cours de période, au jour près, sans changer la date de facturation. */
export function planChange(from: number, to: number, days: number, left: number) {
  if (!(from >= 0) || !(to >= 0) || !(days > 0) || !(left >= 0) || left > days) return null;
  const credit = cents((from * left) / days);
  const charge = cents((to * left) / days);
  return { credit, charge, due: cents(charge - credit), next: to };
}

// Noms des robots tels qu'ils se lisent dans robots.txt, relevés le 24/12/2026.
export const AI_BOTS = {
  training: ["GPTBot", "ClaudeBot", "Google-Extended", "Applebot-Extended", "meta-externalagent", "MistralAI-Training", "CCBot", "Bytespider"],
  search: ["OAI-SearchBot", "Claude-SearchBot", "PerplexityBot", "MistralAI-Index", "DuckAssistBot", "Amzn-SearchBot", "Meta-WebIndexer"],
  visit: ["ChatGPT-User", "Claude-User", "Perplexity-User", "MistralAI-User"],
} as const;
export type BotKind = keyof typeof AI_BOTS;
export const BOT_KINDS = Object.keys(AI_BOTS) as BotKind[];

export function robotsRules(blocked: readonly BotKind[]): string {
  const names = BOT_KINDS.filter((k) => blocked.includes(k)).flatMap((k) => AI_BOTS[k]);
  return names.length ? [...names.map((n) => `User-agent: ${n}`), "Disallow: /"].join("\n") : "";
}
