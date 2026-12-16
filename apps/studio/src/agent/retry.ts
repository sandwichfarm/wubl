/**
 * Waiting out transient provider errors inside a turn, so one busy moment does not end the agent's work.
 *
 * Retried: OpenRouter's in-flight budget 402 (credits are reserved for requests still running or settling; the
 * balance is fine), 429 rate limits, 408, 5xx/529 overload, and network failures. Not retried: a 402 for an empty
 * balance or a key limit, a single request too large for the budget (`weight_exceeds_budget`), refused keys and bad
 * requests: waiting would not change those.
 */

export interface Failure {
  readonly status?: number;
  /** OpenRouter `error.metadata.limit_source` / `reason`, when the body had them. */
  readonly limitSource?: string;
  readonly reason?: string;
  /** A documented error code (ChatGPT plan usage), when the body had one. */
  readonly code?: string;
  /** Seconds, from a `Retry-After` header the page could read. */
  readonly retryAfter?: number;
  readonly message: string;
}

export type Verdict = { readonly retry: false } | { readonly retry: true; readonly why: string };

export function classify(f: Failure): Verdict {
  const s = f.status;
  // ChatGPT plan usage limit: requests pause until the person acts; waiting it out here would only spend the turn.
  if (f.code === 'subscription_sharing_usage_limit_exceeded') return { retry: false };
  if (f.code === 'subscription_sharing_usage_unavailable' || f.code === 'subscription_sharing_user_unavailable') return { retry: true, why: 'ChatGPT busy' };
  if (f.code) return s !== undefined && s >= 500 ? { retry: true, why: `provider error ${s}` } : { retry: false };
  if (s === 402) {
    if (f.reason === 'weight_exceeds_budget') return { retry: false };
    if (f.limitSource === 'openrouter_in_flight_budget' || f.reason === 'in_flight_budget_exhausted' || /in-flight/i.test(f.message))
      return { retry: true, why: 'credits held for requests still settling' };
    return { retry: false };
  }
  if (s === 429) return { retry: true, why: 'rate limited' };
  if (s === 408) return { retry: true, why: 'request timed out' };
  if (s === 529 || s === 503) return { retry: true, why: 'provider overloaded' };
  if (s !== undefined && s >= 500) return { retry: true, why: `provider error ${s}` };
  if (s === undefined && /failed to fetch|network|load failed|ECONNRESET|socket/i.test(f.message)) return { retry: true, why: 'network error' };
  return { retry: false };
}

export interface RetryPolicy {
  /** Retries after the first attempt. */
  readonly retries: number;
  readonly baseMs: number;
  readonly maxMs: number;
  /** Give up once the waits so far would pass this. */
  readonly budgetMs: number;
  readonly random: () => number;
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}

export const sleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  if (signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
  const t = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); };
  signal.addEventListener('abort', onAbort, { once: true });
});

export const DEFAULT_POLICY: RetryPolicy = { retries: 6, baseMs: 2000, maxMs: 30000, budgetMs: 120000, random: Math.random, sleep };

/** The wait before retry `n` (0-based): the provider's `Retry-After` when readable, else exponential backoff with jitter. */
export function delayFor(n: number, f: Failure, p: RetryPolicy): number {
  if (f.retryAfter !== undefined && f.retryAfter >= 0) return Math.min(p.maxMs, Math.max(250, f.retryAfter * 1000));
  const exp = Math.min(p.maxMs, p.baseMs * 2 ** n);
  return Math.round(exp / 2 + (exp / 2) * p.random());
}

export interface Waiting { readonly why: string; readonly ms: number; readonly attempt: number; readonly of: number }

/**
 * Run `once`, retrying failures that `toFailure` maps to a retryable verdict. `onWait` hears each wait (and `null`
 * when the request is under way again), so the panel can say what is happening. A STOP during a wait ends it at once.
 */
export async function withRetry<T>(
  once: () => Promise<T>,
  opts: { signal: AbortSignal; toFailure: (e: unknown) => Failure | null; onWait?: (w: Waiting | null) => void; policy?: Partial<RetryPolicy> },
): Promise<T> {
  const p = { ...DEFAULT_POLICY, ...opts.policy };
  let waited = 0;
  for (let n = 0; ; n++) {
    try {
      return await once();
    } catch (e) {
      const f = opts.toFailure(e);
      const v = f ? classify(f) : { retry: false as const };
      if (!f || !v.retry || n >= p.retries || opts.signal.aborted) throw e;
      const ms = delayFor(n, f, p);
      if (waited + ms > p.budgetMs) throw e;
      waited += ms;
      opts.onWait?.({ why: v.why, ms, attempt: n + 2, of: p.retries + 1 });
      try { await p.sleep(ms, opts.signal); } finally { opts.onWait?.(null); }
    }
  }
}

/** `Retry-After` as seconds: a number of seconds or an HTTP date. */
export function parseRetryAfter(h: string | null | undefined, now = Date.now()): number | undefined {
  if (!h) return undefined;
  const n = Number(h);
  if (Number.isFinite(n)) return Math.max(0, n);
  const t = Date.parse(h);
  return Number.isFinite(t) ? Math.max(0, (t - now) / 1000) : undefined;
}
