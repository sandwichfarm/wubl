/**
 * Token accounting for the agent. Providers report usage per request (one model reply), not per tool call, so the
 * unit here is the request; a turn and a conversation are sums of them. A tool call's own share is estimated from
 * the size of the result it sent back, which every later request in the conversation carries as input.
 *
 * `input` is always the whole prompt, cached part included: Anthropic reports the uncached part only (with cache
 * reads and writes beside it), OpenAI-style APIs report the whole prompt with the cached part inside.
 */

export interface Usage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  /** Thinking tokens, when reported separately (already counted in `output`). */
  readonly reasoning: number;
  /** What the provider charged, in USD, when it says (OpenRouter does). */
  readonly cost?: number;
}

/** One model request: what it used and how long it took. Entries are plain data, so they can be saved with a conversation. */
export interface RequestUsage {
  /** null when the provider sent no usage (local servers, some gateways). */
  readonly usage: Usage | null;
  readonly model: string;
  readonly ms: number;
  /** Waits for retries before it went through. */
  readonly retries: number;
}

/** A request as a conversation keeps it: `at` is the index of the first entry its reply wrote. */
export type RequestRecord = RequestUsage & { readonly at: number };

export interface Totals {
  readonly requests: number;
  /** Requests without usage: the totals leave them out. */
  readonly unknown: number;
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly reasoning: number;
  /** Summed over the requests that reported one; undefined when none did. */
  readonly cost?: number;
  /** The newest request's prompt: how big the context is now. */
  readonly context: number;
  readonly ms: number;
  readonly retries: number;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Anthropic Messages `usage`. */
export function fromAnthropic(u: unknown): Usage | null {
  if (!u || typeof u !== 'object') return null;
  const o = u as Record<string, unknown>;
  if (o.input_tokens === undefined && o.output_tokens === undefined) return null;
  const cacheRead = num(o.cache_read_input_tokens), cacheWrite = num(o.cache_creation_input_tokens);
  return { input: num(o.input_tokens) + cacheRead + cacheWrite, output: num(o.output_tokens), cacheRead, cacheWrite, reasoning: 0 };
}

/** OpenAI chat-completions `usage`, with OpenRouter's `cost` and cache-write count when present. */
export function fromChat(u: unknown): Usage | null {
  if (!u || typeof u !== 'object') return null;
  const o = u as Record<string, unknown>;
  if (o.prompt_tokens === undefined && o.completion_tokens === undefined) return null;
  const pd = (o.prompt_tokens_details ?? {}) as Record<string, unknown>;
  const cd = (o.completion_tokens_details ?? {}) as Record<string, unknown>;
  // DeepSeek reports cache hits at the top level instead.
  const cacheRead = num(pd.cached_tokens) || num(o.prompt_cache_hit_tokens);
  return {
    input: num(o.prompt_tokens), output: num(o.completion_tokens), cacheRead, cacheWrite: num(pd.cache_write_tokens), reasoning: num(cd.reasoning_tokens),
    ...(typeof o.cost === 'number' ? { cost: o.cost } : {}),
  };
}

/** OpenAI Responses `usage` (ChatGPT plan): input includes the cached part. */
export function fromResponses(u: unknown): Usage | null {
  if (!u || typeof u !== 'object') return null;
  const o = u as Record<string, unknown>;
  if (o.input_tokens === undefined && o.output_tokens === undefined) return null;
  const id = (o.input_tokens_details ?? {}) as Record<string, unknown>;
  const od = (o.output_tokens_details ?? {}) as Record<string, unknown>;
  return { input: num(o.input_tokens), output: num(o.output_tokens), cacheRead: num(id.cached_tokens), cacheWrite: 0, reasoning: num(od.reasoning_tokens) };
}

export const EMPTY: Totals = { requests: 0, unknown: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, context: 0, ms: 0, retries: 0 };

export function total(reqs: Iterable<RequestUsage>): Totals {
  let t: Totals = EMPTY;
  for (const r of reqs) {
    const u = r.usage;
    t = {
      requests: t.requests + 1, unknown: t.unknown + (u ? 0 : 1),
      input: t.input + (u?.input ?? 0), output: t.output + (u?.output ?? 0), cacheRead: t.cacheRead + (u?.cacheRead ?? 0),
      cacheWrite: t.cacheWrite + (u?.cacheWrite ?? 0), reasoning: t.reasoning + (u?.reasoning ?? 0),
      ...(u?.cost !== undefined || t.cost !== undefined ? { cost: (t.cost ?? 0) + (u?.cost ?? 0) } : {}),
      context: u ? u.input : t.context, ms: t.ms + r.ms, retries: t.retries + r.retries,
    };
  }
  return t;
}

/** A rough token count for text the model will read (about four characters a token). Shown with a ~. */
export const estimate = (text: string): number => Math.ceil(text.length / 4);

export function tokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 10000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 1e6) return `${Math.round(n / 1000)}k`;
  return `${(n / 1e6).toFixed(2)}M`;
}

export function usd(c: number): string {
  if (c === 0) return '$0';
  if (c < 0.01) return `$${c.toFixed(4)}`;
  if (c < 1) return `$${c.toFixed(3)}`;
  return `$${c.toFixed(2)}`;
}

/** "↑12k (9.8k cached) ↓420 · $0.012": in, out, and cost when known. */
export function line(t: Pick<Totals, 'input' | 'output' | 'cacheRead' | 'cost'>, withCache = true): string {
  const cached = withCache && t.cacheRead ? ` (${tokens(t.cacheRead)} cached)` : '';
  return `↑${tokens(t.input)}${cached} ↓${tokens(t.output)}${t.cost !== undefined ? ` · ${usd(t.cost)}` : ''}`;
}
