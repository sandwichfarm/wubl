import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blank } from '../src/agent/connections.ts';
import { API, planFetch, revoke, verifyIdToken, type ChatGPTBridge, type TokenSet } from '../src/agent/chatgpt.ts';
import { DelegateRun, type Member } from '../src/agent/delegate.ts';
import { inline, parse, plain } from '../src/agent/markdown.ts';
import { failureOf, listModels, provider } from '../src/agent/providers.ts';
import type { Store } from '../src/state.svelte.ts';

const request = vi.fn<typeof fetch>();
beforeEach(() => {
  request.mockReset().mockRejectedValue(new Error('unexpected request'));
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('window', {});
  vi.stubGlobal('localStorage', { getItem: () => null });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('model discovery and request failures', () => {
  const endpoint = 'https://fake.invalid/catalog/';
  it('uses the provider-specific credential header and catalog ordering for a custom endpoint', async () => {
    const data = [{ id: 'models/z' }, { id: 'models/a' }];
    request.mockResolvedValueOnce(Response.json({ data })).mockResolvedValueOnce(Response.json({ data }));
    const signal = new AbortController().signal;
    expect(await listModels(provider('anthropic'), 'fixture', endpoint, signal)).toEqual(['models/z', 'models/a']);
    expect(request).toHaveBeenNthCalledWith(1, endpoint + 'v1/models?limit=100', {
      headers: expect.objectContaining({ 'x-api-key': 'fixture', 'anthropic-dangerous-direct-browser-access': 'true' }), signal,
    });
    expect(await listModels(provider('gemini'), 'fixture', endpoint, signal)).toEqual(['a', 'z']);
    expect(request).toHaveBeenNthCalledWith(2, endpoint + 'models', {
      headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json' }, signal,
    });
  });

  it.each(['anthropic', 'openai'])('keeps %s catalog failures distinct from cancellation and transport failures', async id => {
    request.mockResolvedValueOnce(Response.json({ error: { message: 'slow down' } }, { status: 429, headers: { 'Retry-After': '8' } }));
    const problem = await listModels(provider(id), 'fixture', endpoint).catch(failureOf);
    expect(problem).toEqual({ status: 429, message: '429: slow down', retryAfter: 8 });
    expect(failureOf(new DOMException('cancelled', 'AbortError'))).toBeNull();
    expect(failureOf(new TypeError('no route'))).toEqual({ message: 'no route' });
    expect(failureOf(new Error('local setting'))).toBeNull();
  });

  it('aborts a pending desktop request once, even before response headers arrive', async () => {
    const api = vi.fn(() => new Promise<never>(() => undefined));
    const apiAbort = vi.fn();
    vi.stubGlobal('window', { wublChatGPT: { api, apiAbort } });
    const abort = new AbortController();
    const pending = planFetch(API + '/models', { signal: abort.signal });
    abort.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(apiAbort).toHaveBeenCalledOnce();
    expect(api).toHaveBeenCalledWith(expect.objectContaining({ id: apiAbort.mock.calls[0]![0] }), expect.any(Function));
    expect(request).not.toHaveBeenCalled();
  });

  it('propagates a stream failure and cancels a separate unread response when the reader closes it', async () => {
    const api = vi.fn<NonNullable<ChatGPTBridge['api']>>(async () => ({ status: 200, headers: {} }));
    const apiAbort = vi.fn();
    vi.stubGlobal('window', { wublChatGPT: { api, apiAbort } });
    const first = await planFetch(API + '/responses');
    api.mock.calls[0]![1]({ type: 'error', message: 'connection ended' });
    await expect(first.text()).rejects.toThrow(new TypeError('connection ended'));
    const second = await planFetch(API + '/responses');
    await second.body!.cancel();
    api.mock.calls[1]![1]({ type: 'end' });
    expect(apiAbort).toHaveBeenCalledExactlyOnceWith(api.mock.calls[1]![0].id);
  });

  it('uses the default backoff after an unavailable revoke endpoint and never sends an access token', async () => {
    vi.useFakeTimers();
    const set: TokenSet = { access: 'first', refresh: 'rotate', idToken: '', savedAt: 1, expiresAt: 3, scopes: [] };
    request.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const result = revoke(set, 'fixture', request);
    await vi.advanceTimersByTimeAsync(499);
    expect(request).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toBe(true);
    const form = request.mock.calls[2]![1]?.body;
    expect(String(form)).toContain('token=rotate');
    expect(String(form)).not.toContain('first');
  });

  it('reports an invalid claim document before looking up a signing key', async () => {
    await expect(verifyIdToken('e30.bm90LWpzb24.AA', { clientId: 'fixture', nonce: 'one', jwks: { keys: [] } }))
      .rejects.toMatchObject({ kind: 'invalid', message: 'The ID token is malformed.' });
  });
});

function delegation(sound: boolean) {
  const commission = vi.fn();
  const work: Partial<Store['sound']> = { commission };
  const host: Partial<Store> = { sound: work as Store['sound'], agentMode: 'assist', undoCount: 0 };
  const member: Member = {
    conn: blank('openai'), model: 'fixture', sound: sound ? 'music' : null,
    caps: { tools: sound ? 'no' : 'yes', music: sound ? 'yes' : 'no', sees: 'no', hears: 'no', speaks: 'no' },
  };
  const open = vi.fn(async () => 'fixture');
  const run = new DelegateRun(host as Store, {
    team: () => ({ max: 1, mode: 'read' }), members: () => [member], open, changed: vi.fn(),
  }, ['texture for intro', 'loop for ending'].map(task => ({ member, task, tracks: [] })));
  return { run, open, commission, member };
}

describe('delegate cancellation and musician consent', () => {
  it('aborts the running request and stops queued work without opening its key', async () => {
    const { run, open } = delegation(false);
    request.mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
      init!.signal!.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')));
    }));
    const done = run.run();
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    run.stopAll();
    await done;
    expect(run.done).toBe(true);
    expect(run.subs.map(s => s.state)).toEqual(['stopped', 'stopped']);
    expect(open).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledOnce();
  });

  it('offers the pending sound commission for approval without granting it or opening a model key', async () => {
    const { run, commission, member, open } = delegation(true);
    commission.mockResolvedValueOnce({ commission: {
      id: 'intro', by: 'agent', status: 'awaiting_approval', idempotency_key: 'job-1', provider: 'offline',
      approval: { reason: 'cost unknown', unknownCost: true }, brief: { name: 'Intro' },
      sent: { count: 2, duration_seconds: 4 },
    } }).mockResolvedValueOnce({ commission: { id: 'outro', by: 'agent', status: 'failed' } });
    await run.run();
    expect(commission).toHaveBeenNthCalledWith(1, expect.objectContaining({ type: 'texture', candidates: 2 }),
      { actor: 'agent', provider: 'conn:' + member.conn.id });
    expect(run.subs[0]?.waiting).toBe('needs your approval');
    expect(run.subs[0]?.out()).toMatchObject({ commission: 'intro', tools: ['sound.commission'], answer: expect.stringContaining('awaiting_approval') });
    expect(run.offers).toEqual([expect.objectContaining({ ref: 'intro', key: 'job-1', type: 'sound.approval' }), null]);
    expect(run.subs[1]?.state).toBe('failed');
    expect(open).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });
});

describe('model reply content', () => {
  it('keeps wrapped quotes and spaced numbered steps separate from the next paragraph', () => {
    const blocks = parse('> First\ncontinued\n# Changes\n\n1. Intro\n\n   Lower the hats\n\n2. Verse\n\nListen again');
    expect(blocks.map(b => b.t)).toEqual(['quote', 'h', 'list', 'p']);
    expect(blocks[0]).toMatchObject({ c: [{ t: 'p', c: [{ v: 'First' }, { t: 'br' }, { v: 'continued' }] }] });
    expect(blocks[2]).toMatchObject({ ordered: true, items: [{ c: [{ t: 'p' }, { t: 'p' }] }, { c: [{ t: 'p' }] }] });
  });

  it('accepts angle-bracket destinations and titles without showing the title or enabling unsupported links', () => {
    const nodes = inline('[Download](<https://samples.invalid/take(1)> "internal caption" ) [Private](<file:///song> "ignored")');
    expect(plain(nodes)).toBe('Download Private');
    expect(nodes.filter(n => n.t === 'a')).toEqual([{ t: 'a', href: 'https://samples.invalid/take(1)', c: [{ t: 'text', v: 'Download' }] }]);
    expect(plain(inline('[plain](<unfinished)'))).toBe('[plain](<unfinished)');
    expect(plain(inline('[note](relative "unfinished)'))).toContain('unfinished');
  });

  it('keeps runs of a different length inside inline code', () => {
    expect(inline('`mix ``bus`` now`')).toEqual([{ t: 'code', v: 'mix ``bus`` now' }]);
  });
});
