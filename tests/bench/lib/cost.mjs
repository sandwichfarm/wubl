// Estimated cost of a run from its recorded usage. APPROXIMATE and configurable: prices change, gateways add
// margins, and long-context tiers are ignored. Override or extend with BENCH_PRICES=path/to/prices.json
// (same shape as DEFAULT_PRICES: "provider:model" → USD per million tokens). A model with no price is reported as
// unpriced (cost null), never guessed. When the provider itself reports a charge (OpenRouter does), that is used.

/**
 * USD per million tokens: input (uncached), output, cacheWrite (5-minute cache write), cacheRead.
 * Anthropic first-party input/output rates as listed in Anthropic's model table (snapshot of 2026-11-03). Cache
 * reads for Opus 5.5 ($0.20) and Sonnet 5.5 ($0.10) are listed rates; Haiku 5.5's cache read is DERIVED (0.1× input,
 * not a listed figure), and its higher rate above 100K-token prompts is ignored. Cache writes are DERIVED as 1.25×
 * input (the 5-minute TTL the studio uses). Verify against the current price page before trusting a cost column.
 * Other providers are deliberately absent: add them in a BENCH_PRICES file from their current price pages.
 */
export const DEFAULT_PRICES = {
  'anthropic:claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'anthropic:claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  'anthropic:claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
};

export function mergePrices(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra ?? {})) {
    if (!v || typeof v !== 'object') throw new Error(`price for ${k} must be an object`);
    for (const f of ['input', 'output']) if (typeof v[f] !== 'number') throw new Error(`price for ${k} needs a numeric ${f}`);
    out[k] = { cacheWrite: v.input, cacheRead: v.input, ...v };
  }
  return out;
}

export const priceFor = (prices, provider, model) => prices[`${provider}:${model}`] ?? null;

/**
 * Cost of summed usage (sumUsage) at a price. `input` includes cache reads and writes (usage.ts convention), so the
 * uncached part is input − cacheRead − cacheWrite; each part is billed at its own rate.
 * Returns { usd, source: 'reported' | 'estimated' | 'unpriced', breakdown }.
 */
export function costOf(totals, price) {
  if (typeof totals.reportedCost === 'number' && totals.unknown === 0) return { usd: round(totals.reportedCost), source: 'reported', breakdown: null };
  if (!price) return { usd: null, source: 'unpriced', breakdown: null };
  const uncached = Math.max(0, totals.input - totals.cacheRead - totals.cacheWrite);
  const m = 1e6;
  const breakdown = {
    input: (uncached * price.input) / m,
    cacheWrite: (totals.cacheWrite * (price.cacheWrite ?? price.input)) / m,
    cacheRead: (totals.cacheRead * (price.cacheRead ?? price.input)) / m,
    output: (totals.output * price.output) / m,
  };
  const usd = breakdown.input + breakdown.cacheWrite + breakdown.cacheRead + breakdown.output;
  return { usd: round(usd), source: 'estimated', breakdown: Object.fromEntries(Object.entries(breakdown).map(([k, v]) => [k, round(v)])) };
}

/** What the same tokens would have cost with no cache at all: how much caching saved. */
export function uncachedCostOf(totals, price) {
  if (!price) return null;
  return round((totals.input * price.input + totals.output * price.output) / 1e6);
}

const round = (x) => Math.round(x * 1e6) / 1e6;
