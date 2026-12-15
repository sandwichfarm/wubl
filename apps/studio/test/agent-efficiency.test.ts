import { describe, expect, it } from 'vitest';
import { classify, delayFor, DEFAULT_POLICY, parseRetryAfter, withRetry, type Failure, type Waiting } from '../src/agent/retry.ts';
import { estimate, fromAnthropic, fromChat, line, tokens, total, type RequestUsage } from '../src/agent/usage.ts';
import { failureOf, ProviderError, settleChat, type ChatMessage } from '../src/agent/providers.ts';

const IN_FLIGHT = 'This request would exceed your available credits given your current in-flight requests. Retry after in-flight requests settle, or add credits.';

describe('classify', () => {
  it('retries the OpenRouter in-flight budget 402, by metadata or by message', () => {
    expect(classify({ status: 402, limitSource: 'openrouter_in_flight_budget', message: 'x' }).retry).toBe(true);
    expect(classify({ status: 402, reason: 'in_flight_budget_exhausted', message: 'x' }).retry).toBe(true);
    expect(classify({ status: 402, message: `402: ${IN_FLIGHT}` }).retry).toBe(true);
  });
  it('does not retry a 402 that waiting cannot fix', () => {
    expect(classify({ status: 402, message: '402: Insufficient credits' }).retry).toBe(false);
    expect(classify({ status: 402, limitSource: 'openrouter_credits', reason: 'weight_exceeds_budget', message: IN_FLIGHT }).retry).toBe(false);
    expect(classify({ status: 402, limitSource: 'openrouter_key_limit', message: 'key limit' }).retry).toBe(false);
  });
  it('retries rate limits, overload and network failures, not auth or bad requests', () => {
    for (const s of [429, 408, 500, 502, 503, 529]) expect(classify({ status: s, message: '' }).retry).toBe(true);
    for (const s of [400, 401, 403, 404, 422]) expect(classify({ status: s, message: '' }).retry).toBe(false);
    expect(classify({ message: 'Failed to fetch' }).retry).toBe(true);
    expect(classify({ message: 'something else' }).retry).toBe(false);
  });
});

describe('withRetry', () => {
  const policy = { sleep: async () => {}, random: () => 0.5 };
  const err = (status: number, extra: Partial<ProviderError['detail']> = {}) => new ProviderError(`${status}: ${IN_FLIGHT}`, status, extra);

  it('waits out the in-flight 402 and returns the reply, reporting each wait', async () => {
    let n = 0;
    const waits: (Waiting | null)[] = [];
    const r = await withRetry(async () => { if (n++ < 2) throw err(402, { limitSource: 'openrouter_in_flight_budget', retryAfter: 3 }); return 'ok'; },
      { signal: new AbortController().signal, toFailure: failureOf, onWait: (w) => waits.push(w), policy });
    expect(r).toBe('ok');
    expect(n).toBe(3);
    expect(waits.filter(Boolean).map((w) => w!.ms)).toEqual([3000, 3000]);
    expect(waits.at(-1)).toBeNull();
  });
  it('throws a non-retryable error at once', async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw new ProviderError('402: Insufficient credits', 402); }, { signal: new AbortController().signal, toFailure: failureOf, policy })).rejects.toThrow('Insufficient');
    expect(n).toBe(1);
  });
  it('gives up after the retry count and after the wait budget', async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw err(429); }, { signal: new AbortController().signal, toFailure: failureOf, policy: { ...policy, retries: 3 } })).rejects.toThrow();
    expect(n).toBe(4);
    n = 0;
    await expect(withRetry(async () => { n++; throw err(429, { retryAfter: 20 }); }, { signal: new AbortController().signal, toFailure: failureOf, policy: { ...policy, budgetMs: 45000 } })).rejects.toThrow();
    expect(n).toBe(3);
  });
  it('STOP during a wait ends it', async () => {
    const ac = new AbortController();
    const p = withRetry(async () => { throw err(429); }, { signal: ac.signal, toFailure: failureOf, onWait: (w) => { if (w) ac.abort(); } });
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('backs off exponentially with jitter, capped', () => {
    const f: Failure = { status: 429, message: '' };
    const p = { ...DEFAULT_POLICY, random: () => 1 };
    expect([0, 1, 2, 3, 4, 5].map((n) => delayFor(n, f, p))).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
    expect(delayFor(0, f, { ...p, random: () => 0 })).toBe(1000);
  });
  it('reads Retry-After as seconds or a date', () => {
    expect(parseRetryAfter('7')).toBe(7);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6);
    expect(parseRetryAfter(null)).toBeUndefined();
  });
});

describe('usage', () => {
  it('counts the whole prompt for Anthropic, cache included', () => {
    expect(fromAnthropic({ input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 9000, cache_creation_input_tokens: 400 }))
      .toEqual({ input: 9500, output: 50, cacheRead: 9000, cacheWrite: 400, reasoning: 0 });
  });
  it('reads OpenAI/OpenRouter usage with cost, cache and reasoning', () => {
    expect(fromChat({ prompt_tokens: 12000, completion_tokens: 300, cost: 0.0123, prompt_tokens_details: { cached_tokens: 10000, cache_write_tokens: 50 }, completion_tokens_details: { reasoning_tokens: 120 } }))
      .toEqual({ input: 12000, output: 300, cacheRead: 10000, cacheWrite: 50, reasoning: 120, cost: 0.0123 });
    expect(fromChat({ prompt_tokens: 10, completion_tokens: 1, prompt_cache_hit_tokens: 8 })?.cacheRead).toBe(8);
    expect(fromChat(undefined)).toBeNull();
  });
  it('sums requests into turn and conversation totals, unknowns apart', () => {
    const u = (input: number, output: number, cost?: number): RequestUsage => ({ usage: { input, output, cacheRead: 0, cacheWrite: 0, reasoning: 0, ...(cost !== undefined ? { cost } : {}) }, model: 'm', ms: 100, retries: 0 });
    const t = total([u(1000, 10, 0.01), { usage: null, model: 'm', ms: 50, retries: 2 }, u(1500, 20, 0.02)]);
    expect(t).toMatchObject({ requests: 3, unknown: 1, input: 2500, output: 30, context: 1500, ms: 250, retries: 2 });
    expect(t.cost).toBeCloseTo(0.03);
    expect(total([u(5, 5)]).cost).toBeUndefined();
    expect(line(t)).toBe('↑2.5k ↓30 · $0.030');
  });
  it('formats', () => {
    expect([999, 1234, 56789, 1_250_000].map(tokens)).toEqual(['999', '1.2k', '57k', '1.25M']);
    expect(estimate('x'.repeat(401))).toBe(101);
  });
});

describe('settleChat', () => {
  const user: ChatMessage = { role: 'user', content: 'go' };
  const ask = (...ids: string[]): ChatMessage => ({ role: 'assistant', content: null, tool_calls: ids.map((id) => ({ id, type: 'function' as const, function: { name: 't', arguments: '{}' } })) });
  const res = (id: string): ChatMessage => ({ role: 'tool', tool_call_id: id, content: '{}' });

  it('keeps finished tool exchanges so the work is not forgotten', () => {
    const h = [user, ask('a'), res('a'), ask('b'), res('b')];
    settleChat(h, 0);
    expect(h).toHaveLength(5);
  });
  it('drops a call that never got its result', () => {
    const h = [user, ask('a'), res('a'), ask('b', 'c'), res('b')];
    settleChat(h, 0);
    expect(h).toHaveLength(3);
  });
  it('drops the message when nothing came back for it', () => {
    const h: ChatMessage[] = [{ role: 'user', content: 'earlier' }, { role: 'assistant', content: 'hi' }, user];
    settleChat(h, 2);
    expect(h).toHaveLength(2);
  });
});
