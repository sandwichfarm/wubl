import { describe, expect, it } from 'vitest';
import { body, events, FORBIDDEN, NAMESPACE, PLAN_CODES, respond, type RespTool } from '../src/agent/responses.ts';
import { toResponses, type Turn } from '../src/agent/history.ts';
import {
  API, authorizeUrl, AUTHORIZE_URL, DISCOVERY_URL, exchange, ISSUER, newAttempt, PLAN_SCOPE, PlanError, planModels, PlanSession,
  readCallback, refresh, REGISTER_CLIENT, RESOURCE, revoke, REVOKE_URL, TOKEN_URL, verifyIdToken, planFetch, type PlanApiEvent, type TokenSet,
} from '../src/agent/chatgpt.ts';
import { classify } from '../src/agent/retry.ts';
import { planEntry } from '../src/agent/claude.ts';
import { statusOf, type Connection } from '../src/agent/connections.ts';
import { fromResponses } from '../src/agent/usage.ts';
import { ProviderError } from '../src/agent/providers.ts';

// ------------------------------------------------------------ helpers

const enc = new TextEncoder();
const sse = (events: readonly unknown[], chunk = 0): ReadableStream<Uint8Array> => {
  const text = events.map((e) => (typeof e === 'string' ? e : `event: x\ndata: ${JSON.stringify(e)}\n\n`)).join('');
  const bytes = enc.encode(text);
  return new ReadableStream({
    start(c) {
      if (chunk > 0) for (let i = 0; i < bytes.length; i += chunk) c.enqueue(bytes.slice(i, i + chunk));
      else c.enqueue(bytes);
      c.close();
    },
  });
};
const streamRes = (evs: readonly unknown[], init: ResponseInit = {}) => new Response(sse(evs), { status: 200, headers: { 'Content-Type': 'text/event-stream' }, ...init });
const json = (j: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(j), { status, headers: { 'Content-Type': 'application/json', ...headers } });

interface Seen { url: string; init?: RequestInit }
const fakeFetch = (reply: (url: string, init?: RequestInit, n?: number) => Response | Promise<Response>) => {
  const seen: Seen[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, init });
    return reply(url, init, seen.length - 1);
  }) as typeof fetch;
  return { f, seen };
};
const form = (init?: RequestInit) => Object.fromEntries(new URLSearchParams(String(init?.body ?? '')));
const signal = () => new AbortController().signal;

const TOOLS: RespTool[] = [
  { name: 'get_session', description: 'Read the session', inputSchema: { type: 'object', properties: {} } },
  { name: 'set_tempo', description: 'Set the tempo', inputSchema: { type: 'object', properties: { bpm: { type: 'number' } }, required: ['bpm'] } },
];

const done = (usage?: unknown, extra: Record<string, unknown> = {}) => ({ type: 'response.completed', response: { model: 'gpt-x', usage, ...extra } });

// ------------------------------------------------------------ body

describe('body', () => {
  it('sends store:false, stream:true, instructions, and the tools in one non-strict wubl namespace', () => {
    const b = body('gpt-x', 'You are wubl.', [], TOOLS);
    expect(b.store).toBe(false);
    expect(b.stream).toBe(true);
    expect(b.instructions).toBe('You are wubl.');
    expect(b.model).toBe('gpt-x');
    const tools = b.tools as { type: string; name: string; tools: { type: string; name: string; strict: boolean; parameters: unknown }[] }[];
    expect(tools).toHaveLength(1);
    expect(tools[0]!.type).toBe('namespace');
    expect(tools[0]!.name).toBe('wubl');
    expect(NAMESPACE).toBe('wubl');
    expect(tools[0]!.tools.map((t) => t.name)).toEqual(['get_session', 'set_tempo']);
    for (const t of tools[0]!.tools) { expect(t.type).toBe('function'); expect(t.strict).toBe(false); }
    expect(tools[0]!.tools[1]!.parameters).toEqual(TOOLS[1]!.inputSchema);
  });

  it('never contains a forbidden field', () => {
    const b = body('gpt-x', 'i', [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] }], TOOLS);
    for (const k of [...FORBIDDEN, 'previous_response_id', 'max_output_tokens', 'temperature', 'top_p']) expect(b).not.toHaveProperty(k);
    expect(Object.keys(b).sort()).toEqual(['input', 'instructions', 'model', 'store', 'stream', 'tools']);
  });

  it('a two-step tool loop resends the full history every time', async () => {
    const turns: Turn[] = [{ role: 'user', text: 'set 90 bpm' }];
    const bodies: Record<string, unknown>[] = [];
    const replies = [
      [{ type: 'response.output_item.done', item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'set_tempo', arguments: '{"bpm":90}' } }, done()],
      [{ type: 'response.output_item.done', item: { type: 'message', id: 'm1', content: [{ type: 'output_text', text: 'Done.' }] } }, done()],
    ];
    const { f } = fakeFetch((_u, init, n) => { bodies.push(JSON.parse(String(init!.body))); return streamRes(replies[n!]!); });
    for (let step = 0; step < 2; step++) {
      const r = await respond('tok', body('gpt-x', 'i', toResponses(turns), TOOLS), signal(), f);
      turns.push({ role: 'assistant', text: r.text, calls: r.calls });
      if (r.stop !== 'tools') break;
      turns.push({ role: 'tool', results: r.calls.map((c) => ({ id: c.id, content: '{"ok":true}' })) });
    }
    expect(bodies).toHaveLength(2);
    for (const b of bodies) {
      for (const k of FORBIDDEN) expect(b).not.toHaveProperty(k);
      expect(b.store).toBe(false);
    }
    expect(bodies[0]!.input).toEqual([{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'set 90 bpm' }] }]);
    expect(bodies[1]!.input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'set 90 bpm' }] },
      { type: 'function_call', call_id: 'call_1', name: 'set_tempo', namespace: 'wubl', arguments: '{"bpm":90}' },
      { type: 'function_call_output', call_id: 'call_1', output: '{"ok":true}' },
    ]);
    expect(turns.at(-1)).toMatchObject({ role: 'assistant', text: 'Done.' });
  });
});

// ------------------------------------------------------------ toResponses

describe('toResponses', () => {
  const img = { type: 'image' as const, mime: 'image/png', data: 'AAAA', caption: 'spectrogram' };
  const wav = { type: 'audio' as const, mime: 'audio/wav', data: 'BBBB', caption: 'render' };

  it('converts turns: messages, namespaced calls, outputs; ids made safe', () => {
    const out = toResponses([
      { role: 'user', text: 'hi' },
      { role: 'assistant', text: 'Looking.', calls: [{ id: 'call:1', name: 'get_session', input: undefined }] },
      { role: 'tool', results: [{ id: 'call:1', content: 'session' }] },
      { role: 'assistant', text: '  ', calls: [] },
    ]);
    expect(out).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Looking.' }] },
      { type: 'function_call', call_id: 'call_1', name: 'get_session', namespace: 'wubl', arguments: '{}' },
      { type: 'function_call_output', call_id: 'call_1', output: 'session' },
    ]);
  });

  it('sends media only with the last tool turn, and never audio', () => {
    const turns: Turn[] = [
      { role: 'user', text: 'look' },
      { role: 'assistant', text: '', calls: [{ id: 'a', name: 'render', input: {} }] },
      { role: 'tool', results: [{ id: 'a', content: 'ok', media: [img] }] },
      { role: 'assistant', text: '', calls: [{ id: 'b', name: 'render', input: {} }] },
      { role: 'tool', results: [{ id: 'b', content: 'ok', media: [img, wav] }] },
    ];
    const out = toResponses(turns);
    const media = out.filter((i) => i.type === 'message' && i.role === 'user' && i.content.some((c) => c.type === 'input_image'));
    expect(media).toHaveLength(1);
    expect(out.at(-1)).toEqual({
      type: 'message', role: 'user',
      content: [
        { type: 'input_text', text: 'Attached by the tools above: spectrogram; render' },
        { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
        { type: 'input_text', text: '(render: not sent, this route takes no audio)' },
      ],
    });
    expect(JSON.stringify(out)).not.toContain('BBBB');
    // Once a later turn follows, the media is gone.
    const later = toResponses([...turns, { role: 'assistant', text: 'Seen.', calls: [] }]);
    expect(JSON.stringify(later)).not.toContain('input_image');
  });
});

// ------------------------------------------------------------ events

describe('events', () => {
  it('parses data payloads across chunk boundaries and CRLF, skipping [DONE] and non-JSON', async () => {
    const text = 'event: a\ndata: {"type":"one"}\n\n: comment\n\ndata: not json\n\nevent: b\r\ndata: {"type":"two",\r\ndata: "n":2}\r\n\r\ndata: [DONE]\n\n';
    const bytes = enc.encode(text);
    const stream = new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < bytes.length; i += 5) c.enqueue(bytes.slice(i, i + 5)); c.close(); } });
    const got: unknown[] = [];
    for await (const e of events(stream)) got.push(e);
    expect(got).toEqual([{ type: 'one' }, { type: 'two', n: 2 }]);
  });
});

// ------------------------------------------------------------ respond

describe('respond', () => {
  it('posts to /responses with the bearer token and reads text, calls and usage', async () => {
    const usage = { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 60 }, output_tokens_details: { reasoning_tokens: 5 } };
    const { f, seen } = fakeFetch(() => streamRes([
      { type: 'response.output_text.delta', delta: 'Hel' },
      { type: 'response.output_item.done', item: { type: 'message', id: 'm1', content: [{ type: 'output_text', text: 'Hello' }] } },
      { type: 'response.output_item.done', item: { type: 'function_call', id: 'fc', call_id: 'call_9', name: 'get_session', arguments: '{"a":1}' } },
      done(usage),
    ]));
    const b = body('gpt-x', 'i', [], TOOLS);
    const r = await respond('secret', b, signal(), f);
    expect(seen[0]!.url).toBe(`${API}/responses`);
    expect((seen[0]!.init!.headers as Record<string, string>).Authorization).toBe('Bearer secret');
    expect(JSON.parse(String(seen[0]!.init!.body))).toEqual(b);
    expect(r).toEqual({ text: 'Hello', calls: [{ id: 'call_9', name: 'get_session', input: { a: 1 } }], stop: 'tools', usage: { input: 100, output: 20, cacheRead: 60, cacheWrite: 0, reasoning: 5 }, model: 'gpt-x' });
  });

  it('falls back to the deltas when no message item arrives, and ends with stop end', async () => {
    const { f } = fakeFetch(() => streamRes([{ type: 'response.output_text.delta', delta: 'a' }, { type: 'response.output_text.delta', delta: 'b' }, done()]));
    const r = await respond('t', body('m', 'i', [], []), signal(), f);
    expect(r.text).toBe('ab');
    expect(r.stop).toBe('end');
    expect(r.usage).toBeNull();
  });

  it('response.incomplete stops with length and drops half-written calls', async () => {
    const { f } = fakeFetch(() => streamRes([
      { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'c', name: 'get_session', arguments: '{' } },
      { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } },
    ]));
    const r = await respond('t', body('m', 'i', [], []), signal(), f);
    expect(r.stop).toBe('length');
    expect(r.calls).toEqual([]);
  });

  it('a refusal stops with refusal', async () => {
    const { f } = fakeFetch(() => streamRes([{ type: 'response.output_item.done', item: { type: 'message', content: [{ type: 'refusal', refusal: 'no' }] } }, done()]));
    expect((await respond('t', body('m', 'i', [], []), signal(), f)).stop).toBe('refusal');
  });

  it('response.failed throws a ProviderError with code, param and the documented status', async () => {
    const { f } = fakeFetch(() => streamRes([{ type: 'response.failed', response: { error: { code: 'subscription_sharing_unsupported_capability', message: 'nope', param: 'model' } } }]));
    const e = await respond('t', body('m', 'i', [], []), signal(), f).catch((x) => x);
    expect(e).toBeInstanceOf(ProviderError);
    expect(e.status).toBe(400);
    expect(e.detail).toEqual({ code: 'subscription_sharing_unsupported_capability', param: 'model' });
    expect(e.message).toBe('subscription_sharing_unsupported_capability: nope');
  });

  it('an error event throws a ProviderError, nested or flat', async () => {
    for (const ev of [
      { type: 'error', error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'limit' } },
      { type: 'error', code: 'subscription_sharing_usage_limit_exceeded', message: 'limit' },
    ]) {
      const { f } = fakeFetch(() => streamRes([ev]));
      const e = await respond('t', body('m', 'i', [], []), signal(), f).catch((x) => x);
      expect(e).toBeInstanceOf(ProviderError);
      expect(e.status).toBe(PLAN_CODES.subscription_sharing_usage_limit_exceeded);
      expect(e.status).toBe(429);
      expect(e.detail.code).toBe('subscription_sharing_usage_limit_exceeded');
    }
  });

  it('a pre-stream failure with an error body keeps the code, the HTTP status and Retry-After', async () => {
    const { f } = fakeFetch(() => json({ error: { code: 'subscription_sharing_usage_unavailable', message: 'busy' } }, 503, { 'retry-after': '7' }));
    const e = await respond('t', body('m', 'i', [], []), signal(), f).catch((x) => x);
    expect(e).toBeInstanceOf(ProviderError);
    expect(e.status).toBe(503);
    expect(e.detail).toEqual({ code: 'subscription_sharing_usage_unavailable', retryAfter: 7 });
  });

  it('a pre-stream failure with a bare detail body', async () => {
    const { f } = fakeFetch(() => json({ detail: 'Not allowed for this client' }, 403));
    const e = await respond('t', body('m', 'i', [], []), signal(), f).catch((x) => x);
    expect(e).toBeInstanceOf(ProviderError);
    expect(e.status).toBe(403);
    expect(e.message).toBe('403: Not allowed for this client');
    expect(e.detail).toEqual({});
  });

  it('a stream that ends without a terminal event is a network error', async () => {
    const { f } = fakeFetch(() => streamRes([{ type: 'response.output_text.delta', delta: 'half' }]));
    const e = await respond('t', body('m', 'i', [], []), signal(), f).catch((x) => x);
    expect(e).toBeInstanceOf(ProviderError);
    expect(e.message.startsWith('network:')).toBe(true);
    expect(e.status).toBeUndefined();
    expect(classify({ status: e.status, message: e.message }).retry).toBe(true);
  });
});

// ------------------------------------------------------------ usage

describe('fromResponses', () => {
  it('reads Responses usage and returns null when absent', () => {
    expect(fromResponses({ input_tokens: 10, output_tokens: 3 })).toEqual({ input: 10, output: 3, cacheRead: 0, cacheWrite: 0, reasoning: 0 });
    expect(fromResponses({ input_tokens: 10, output_tokens: 3, input_tokens_details: { cached_tokens: 4 }, output_tokens_details: { reasoning_tokens: 2 } }))
      .toEqual({ input: 10, output: 3, cacheRead: 4, cacheWrite: 0, reasoning: 2 });
    expect(fromResponses(undefined)).toBeNull();
    expect(fromResponses({})).toBeNull();
    expect(fromResponses('x')).toBeNull();
  });
});

// ------------------------------------------------------------ retry

describe('classify: ChatGPT plan codes', () => {
  it('does not retry the usage limit, even as a 429', () => {
    expect(classify({ status: 429, code: 'subscription_sharing_usage_limit_exceeded', message: '' }).retry).toBe(false);
    expect(classify({ code: 'subscription_sharing_usage_limit_exceeded', message: '' }).retry).toBe(false);
  });
  it('retries the unavailable codes', () => {
    for (const code of ['subscription_sharing_usage_unavailable', 'subscription_sharing_user_unavailable']) {
      expect(classify({ status: 503, code, message: '' }).retry).toBe(true);
      expect(classify({ code, message: '' }).retry).toBe(true);
    }
  });
  it('does not retry other plan codes with 4xx, retries them with 5xx', () => {
    for (const code of ['subscription_sharing_user_not_eligible', 'subscription_sharing_unsupported_capability', 'subscription_sharing_invalid_user', 'chatpass_v2_scope_not_authorized']) {
      expect(classify({ status: PLAN_CODES[code], code, message: '' }).retry).toBe(false);
    }
    expect(classify({ status: 500, code: 'something_else', message: '' }).retry).toBe(true);
  });
  it('leaves code-less behaviour unchanged', () => {
    expect(classify({ status: 429, message: '' }).retry).toBe(true);
    expect(classify({ status: 401, message: '' }).retry).toBe(false);
    expect(classify({ message: 'network: cut' }).retry).toBe(true);
  });
});

// ------------------------------------------------------------ planEntry

describe('planEntry', () => {
  const pe = (code: string, param?: string) => new ProviderError(`${code}: x`, PLAN_CODES[code], { code, ...(param ? { param } : {}) });
  it('maps the usage limit to the limit card', () => {
    expect(planEntry(pe('subscription_sharing_usage_limit_exceeded'), 'gpt-x')).toMatchObject({ kind: 'error', plan: 'limit' });
  });
  it('maps an unsupported model to the model card only when param names the model', () => {
    expect(planEntry(pe('subscription_sharing_unsupported_capability', 'model'), 'gpt-x')).toMatchObject({ kind: 'error', plan: 'model', model: 'gpt-x' });
    const other = planEntry(pe('subscription_sharing_unsupported_capability', 'tools[0].type'), 'gpt-x');
    expect(other?.kind).toBe('error');
    expect(other).not.toHaveProperty('plan');
    expect(planEntry(pe('subscription_sharing_unsupported_capability'), 'gpt-x')).not.toHaveProperty('plan');
  });
  it('maps an ended session to the sign-in card', () => {
    expect(planEntry(new PlanError('ended', 'ended', 'invalid_grant'), 'm')).toMatchObject({ kind: 'error', plan: 'signin' });
    expect(planEntry(new PlanError('nope', 'transient'), 'm')).not.toHaveProperty('plan');
  });
  it('maps not eligible to the ineligible card', () => {
    expect(planEntry(pe('subscription_sharing_user_not_eligible'), 'm')).toMatchObject({ kind: 'error', plan: 'ineligible' });
  });
  it.each(['subscription_sharing_usage_unavailable', 'subscription_sharing_user_unavailable'])('offers a later retry without an account action for %s', code => {
    expect(planEntry(pe(code), 'm')).toEqual({ kind: 'error', text: expect.stringMatching(/unavailable.*later/) });
  });
  it('keeps the provider message for a new plan error code', () => {
    const failure = new ProviderError('Workspace paused', 403, { code: 'workspace_paused' });
    expect(planEntry(failure, 'm')).toEqual({ kind: 'error', text: 'ChatGPT plan: Workspace paused' });
  });
  it('returns null for ordinary errors', () => {
    expect(planEntry(new Error('x'), 'm')).toBeNull();
    expect(planEntry(new ProviderError('500: x', 500), 'm')).toBeNull();
  });
});

// ------------------------------------------------------------ statusOf

describe('statusOf: chatgpt-plan', () => {
  const conn = (o: Partial<Connection> = {}): Connection => ({ id: 'c1', name: 'ChatGPT', provider: 'chatgpt-plan', model: 'gpt-x', baseURL: '', effort: 'high', color: '#FF6B1A', ...o });
  const account = { clientId: 'oaiapp_1', sub: 'u', email: 'a@b.c', signedIn: true, planUse: true };
  it('needs the desktop app', () => expect(statusOf(conn({ account }), 'unlocked', false)).toBe('desktop'));
  it('needs a signed-in account', () => {
    expect(statusOf(conn(), 'unlocked', true)).toBe('signin');
    expect(statusOf(conn({ account: { ...account, signedIn: false } }), 'unlocked', true)).toBe('signin');
  });
  it('is locked until the vault is unlocked', () => {
    expect(statusOf(conn({ account }), 'locked', true)).toBe('locked');
    expect(statusOf(conn({ account }), 'off', true)).toBe('locked');
  });
  it('is not allowed without plan usage', () => expect(statusOf(conn({ account: { ...account, planUse: false } }), 'unlocked', true)).toBe('noplan'));
  it('is ready with a model, set up without one', () => {
    expect(statusOf(conn({ account }), 'unlocked', true)).toBe('ready');
    expect(statusOf(conn({ account, model: '' }), 'unlocked', true)).toBe('setup');
  });
});

// ------------------------------------------------------------ authorization request

describe('authorize', () => {
  it('newAttempt makes a loopback redirect and an S256 challenge of the verifier', async () => {
    const a = await newAttempt(43210, null);
    expect(a.redirectUri).toBe('http://127.0.0.1:43210/auth/callback');
    expect(a.clientId).toBeNull();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(a.verifier)));
    expect(a.challenge).toBe(Buffer.from(digest).toString('base64url'));
    expect(a.verifier.length).toBeGreaterThanOrEqual(43);
    const b = await newAttempt(43210, null);
    expect(b.state).not.toBe(a.state);
    expect(b.nonce).not.toBe(a.nonce);
  });

  it('a first registration sends dynamic_agent_client, the app name and the host id', async () => {
    const a = await newAttempt(5000, null);
    const u = new URL(authorizeUrl(a, 'urn:uuid:host', { idTokenHint: 'x', loginHint: 'y' }));
    expect(`${u.origin}${u.pathname}`).toBe(AUTHORIZE_URL);
    const q = Object.fromEntries(u.searchParams);
    expect(q).toMatchObject({
      client_id: REGISTER_CLIENT, agent_name_hint: 'wubl', ext_agent_host_id: 'urn:uuid:host', response_type: 'code',
      redirect_uri: 'http://127.0.0.1:5000/auth/callback', resource: RESOURCE, state: a.state, nonce: a.nonce,
      code_challenge_method: 'S256', code_challenge: a.challenge,
    });
    expect(q.client_id).toBe('dynamic_agent_client');
    expect(q.scope!.split(' ')).toEqual(expect.arrayContaining(['openid', 'offline_access', PLAN_SCOPE]));
    expect(q.scope!.split(' ')).toContain('chatgpt.tokens.use.direct');
    expect(q).not.toHaveProperty('id_token_hint');
    expect(q).not.toHaveProperty('login_hint');
    expect(q).not.toHaveProperty('prompt');
  });

  it('a reauthorization sends the issued client id and hints, never the name', async () => {
    const a = await newAttempt(5001, 'oaiapp_abc');
    const q = Object.fromEntries(new URL(authorizeUrl(a, 'urn:uuid:host', { idTokenHint: 'idt', loginHint: 'a@b.c', consent: true })).searchParams);
    expect(q.client_id).toBe('oaiapp_abc');
    expect(q).not.toHaveProperty('agent_name_hint');
    expect(q).toMatchObject({ ext_agent_host_id: 'urn:uuid:host', id_token_hint: 'idt', login_hint: 'a@b.c', prompt: 'consent' });
  });
});

describe('readCallback', () => {
  const first = { state: 's1', nonce: 'n', verifier: 'v', redirectUri: 'http://127.0.0.1:1/auth/callback', clientId: null };
  const again = { ...first, clientId: 'oaiapp_1' };
  const kind = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof PlanError ? e.kind : 'other'; } return 'none'; };

  it('rejects a state mismatch', () => {
    expect(kind(() => readCallback({ state: 'other', code: 'c', client_id: 'oaiapp_1' }, first))).toBe('invalid');
    expect(kind(() => readCallback({ code: 'c', client_id: 'oaiapp_1' }, first))).toBe('invalid');
  });
  it('reports access_denied as denied, other errors as invalid', () => {
    expect(kind(() => readCallback({ state: 's1', error: 'access_denied' }, first))).toBe('denied');
    expect(kind(() => readCallback({ state: 's1', error: 'server_error' }, first))).toBe('invalid');
    expect(kind(() => readCallback({ state: 's1' }, first))).toBe('invalid');
  });
  it('a first registration needs an issued client id back', () => {
    expect(kind(() => readCallback({ state: 's1', code: 'c' }, first))).toBe('invalid');
    expect(kind(() => readCallback({ state: 's1', code: 'c', client_id: REGISTER_CLIENT }, first))).toBe('invalid');
    expect(readCallback({ state: 's1', code: 'c', client_id: 'oaiapp_new' }, first)).toEqual({ code: 'c', clientId: 'oaiapp_new' });
  });
  it('a reauthorization keeps its client id and refuses a different one', () => {
    expect(readCallback({ state: 's1', code: 'c' }, again)).toEqual({ code: 'c', clientId: 'oaiapp_1' });
    expect(readCallback({ state: 's1', code: 'c', client_id: 'oaiapp_1' }, again)).toEqual({ code: 'c', clientId: 'oaiapp_1' });
    expect(kind(() => readCallback({ state: 's1', code: 'c', client_id: 'oaiapp_2' }, again))).toBe('invalid');
  });
});

// ------------------------------------------------------------ token endpoint

const SET: TokenSet = { access: 'a0', refresh: 'r0', idToken: 'id0', expiresAt: 0, scopes: ['openid', PLAN_SCOPE], savedAt: 0 };

describe('exchange and refresh', () => {
  const attempt = { state: 's', nonce: 'n', verifier: 'ver', redirectUri: 'http://127.0.0.1:9/auth/callback', clientId: null };

  it('exchange posts the code with the verifier and keeps the granted scopes', async () => {
    const { f, seen } = fakeFetch(() => json({ access_token: 'a1', refresh_token: 'r1', id_token: 'id1', expires_in: 3600, scope: `openid ${PLAN_SCOPE}` }));
    const set = await exchange('code1', 'oaiapp_1', attempt, f, 1000);
    expect(seen[0]!.url).toBe(TOKEN_URL);
    expect(form(seen[0]!.init)).toEqual({ grant_type: 'authorization_code', client_id: 'oaiapp_1', code: 'code1', code_verifier: 'ver', redirect_uri: attempt.redirectUri, resource: RESOURCE });
    expect(set).toEqual({ access: 'a1', refresh: 'r1', idToken: 'id1', expiresAt: 1000 + 3600_000, scopes: ['openid', PLAN_SCOPE], savedAt: 1000 });
  });

  it('exchange without an ID token is invalid', async () => {
    const { f } = fakeFetch(() => json({ access_token: 'a1', refresh_token: 'r1' }));
    await expect(exchange('c', 'oaiapp_1', attempt, f)).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('refresh sends the issued client id, the resource and no scope; keeps what is not returned', async () => {
    const { f, seen } = fakeFetch(() => json({ access_token: 'a2', refresh_token: 'r2', expires_in: 60 }));
    const next = await refresh(SET, 'oaiapp_1', f, 5000);
    const q = form(seen[0]!.init);
    expect(q).toEqual({ grant_type: 'refresh_token', client_id: 'oaiapp_1', refresh_token: 'r0', resource: RESOURCE });
    expect(q).not.toHaveProperty('scope');
    expect(next).toEqual({ access: 'a2', refresh: 'r2', idToken: 'id0', expiresAt: 65_000, scopes: SET.scopes, savedAt: 5000 });
  });

  it('terminal codes end the session', async () => {
    for (const code of ['invalid_grant', 'refresh_token_expired', 'refresh_token_reused', 'refresh_token_invalidated', 'invalid_refresh_token', 'token_expired']) {
      const { f } = fakeFetch(() => json({ error: code }, 400));
      await expect(refresh(SET, 'oaiapp_1', f)).rejects.toMatchObject({ kind: 'ended', code });
    }
    const { f } = fakeFetch(() => json({ error: { code: 'refresh_token_expired' } }, 401));
    await expect(refresh(SET, 'oaiapp_1', f)).rejects.toMatchObject({ kind: 'ended' });
    await expect(refresh({ ...SET, refresh: '' }, 'oaiapp_1', f)).rejects.toMatchObject({ kind: 'ended' });
  });

  it('invalid_client is a client error, 5xx and network failures are transient', async () => {
    await expect(refresh(SET, 'x', fakeFetch(() => json({ error: 'invalid_client' }, 401)).f)).rejects.toMatchObject({ kind: 'client' });
    await expect(refresh(SET, 'x', fakeFetch(() => json({}, 502)).f)).rejects.toMatchObject({ kind: 'transient' });
    await expect(refresh(SET, 'x', fakeFetch(() => new Response('oops', { status: 500 })).f)).rejects.toMatchObject({ kind: 'transient' });
    await expect(refresh(SET, 'x', fakeFetch(() => { throw new TypeError('Failed to fetch'); }).f)).rejects.toMatchObject({ kind: 'transient' });
    await expect(refresh(SET, 'x', fakeFetch(() => json({ error: 'invalid_request' }, 400)).f)).rejects.toMatchObject({ kind: 'invalid' });
  });
});

describe('revoke', () => {
  const noWait = async () => {};
  const discovery = (url: string) => (url === DISCOVERY_URL ? json({ revocation_endpoint: `${ISSUER}/oauth/revoke2` }) : null);

  it('an empty 200 is confirmed; posts the refresh token to the discovered endpoint', async () => {
    const { f, seen } = fakeFetch((url) => discovery(url) ?? new Response(null, { status: 200 }));
    expect(await revoke(SET, 'oaiapp_1', f, noWait)).toBe(true);
    expect(seen[1]!.url).toBe(`${ISSUER}/oauth/revoke2`);
    expect(form(seen[1]!.init)).toEqual({ token: 'r0', token_type_hint: 'refresh_token', client_id: 'oaiapp_1' });
  });

  it('ignores a discovered endpoint off the issuer and uses the known one', async () => {
    const { f, seen } = fakeFetch((url) => (url === DISCOVERY_URL ? json({ revocation_endpoint: 'https://evil.example/revoke' }) : new Response(null, { status: 200 })));
    expect(await revoke(SET, 'oaiapp_1', f, noWait)).toBe(true);
    expect(seen[1]!.url).toBe(REVOKE_URL);
  });

  it('retries 5xx and network failures with the injected wait', async () => {
    const waits: number[] = [];
    let n = 0;
    const { f } = fakeFetch((url) => {
      if (url === DISCOVERY_URL) throw new TypeError('offline');
      n++;
      if (n === 1) throw new TypeError('Failed to fetch');
      if (n === 2) return new Response('', { status: 503 });
      return new Response(null, { status: 200 });
    });
    expect(await revoke(SET, 'c', f, async (ms) => { waits.push(ms); })).toBe(true);
    expect(n).toBe(3);
    expect(waits).toEqual([500, 1000]);
  });

  it('gives up after four tries, and a 4xx is not confirmed', async () => {
    let n = 0;
    expect(await revoke(SET, 'c', fakeFetch((url) => discovery(url) ?? (n++, new Response('', { status: 500 }))).f, noWait)).toBe(false);
    expect(n).toBe(4);
    n = 0;
    expect(await revoke(SET, 'c', fakeFetch((url) => discovery(url) ?? (n++, new Response('', { status: 400 }))).f, noWait)).toBe(false);
    expect(n).toBe(1);
  });

  it('nothing to revoke without a refresh token', async () => {
    const { f, seen } = fakeFetch(() => new Response(null));
    expect(await revoke({ ...SET, refresh: '' }, 'c', f, noWait)).toBe(true);
    expect(seen).toHaveLength(0);
  });
});

// ------------------------------------------------------------ ID token

describe('verifyIdToken', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const jwks = { keys: [{ kty: 'RSA', kid: 'k1', n: pub.n, e: pub.e, alg: 'RS256', use: 'sig' }] };
  const b64u = (s: string | Uint8Array) => Buffer.from(s).toString('base64url');
  const NOW = 1_800_000_000_000;
  const good = { iss: ISSUER, aud: 'oaiapp_1', sub: 'user-1', email: 'a@b.c', nonce: 'n1', exp: NOW / 1000 + 600, iat: NOW / 1000 };
  const jwt = async (claims: Record<string, unknown>, o: { key?: CryptoKey; kid?: string; alg?: string } = {}) => {
    const head = b64u(JSON.stringify({ alg: o.alg ?? 'RS256', kid: o.kid ?? 'k1', typ: 'JWT' }));
    const payload = b64u(JSON.stringify(claims));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', o.key ?? pair.privateKey, enc.encode(`${head}.${payload}`));
    return `${head}.${payload}.${b64u(new Uint8Array(sig))}`;
  };
  const check = (token: string, o: { clientId?: string; nonce?: string } = {}) => verifyIdToken(token, { clientId: o.clientId ?? 'oaiapp_1', nonce: o.nonce ?? 'n1', jwks, now: NOW });

  it('accepts a good token', async () => {
    expect(await check(await jwt(good))).toEqual({ sub: 'user-1', email: 'a@b.c' });
    expect(await check(await jwt({ ...good, aud: ['other', 'oaiapp_1'] }))).toMatchObject({ sub: 'user-1' });
  });
  it('rejects a bad signature', async () => {
    await expect(check(await jwt(good, { key: other.privateKey }))).rejects.toMatchObject({ kind: 'invalid' });
    const t = (await jwt(good)).split('.');
    await expect(check(`${t[0]}.${b64u(JSON.stringify({ ...good, sub: 'someone-else' }))}.${t[2]}`)).rejects.toMatchObject({ kind: 'invalid' });
  });
  it('rejects the wrong issuer, audience, expiry and nonce', async () => {
    await expect(check(await jwt({ ...good, iss: 'https://evil.example' }))).rejects.toThrow(/issuer/);
    await expect(check(await jwt({ ...good, aud: 'oaiapp_2' }))).rejects.toThrow(/another client/);
    await expect(check(await jwt({ ...good, exp: NOW / 1000 - 3600 }))).rejects.toThrow(/expired/);
    await expect(check(await jwt({ ...good, nonce: 'n2' }))).rejects.toThrow(/does not match/);
  });
  it('rejects malformed tokens, other algorithms and unknown keys', async () => {
    await expect(check('a.b')).rejects.toMatchObject({ kind: 'invalid' });
    await expect(check(await jwt(good, { alg: 'HS256' }))).rejects.toThrow(/HS256/);
    await expect(check(await jwt(good, { kid: 'k2' }))).rejects.toThrow(/No OpenAI key/);
  });
});

// ------------------------------------------------------------ models

describe('planModels', () => {
  it('lists the picker models in order, with display names', async () => {
    const { f, seen } = fakeFetch(() => json({ models: [
      { slug: 'gpt-b', display_name: 'GPT B', visibility: 'list' },
      { slug: 'gpt-hidden', display_name: 'Hidden', visibility: 'hide' },
      { slug: 'gpt-a', visibility: 'list' },
      { display_name: 'No slug', visibility: 'list' },
    ] }));
    expect(await planModels('acc', f)).toEqual([{ slug: 'gpt-b', name: 'GPT B' }, { slug: 'gpt-a', name: 'gpt-a' }]);
    expect(seen[0]!.url).toBe(`${API}/models`);
    expect((seen[0]!.init!.headers as Record<string, string>).Authorization).toBe('Bearer acc');
  });
  it('fails as transient on 5xx and invalid on 4xx', async () => {
    await expect(planModels('a', fakeFetch(() => json({}, 502)).f)).rejects.toMatchObject({ kind: 'transient' });
    await expect(planModels('a', fakeFetch(() => json({}, 401)).f)).rejects.toMatchObject({ kind: 'invalid' });
    await expect(planModels('a', fakeFetch(() => json({})).f)).rejects.toThrow(/unexpected shape \(empty\)/);
    await expect(planModels('a', fakeFetch(() => json({ models: [{ slug: 'x', visibility: 'hide' }] })).f)).rejects.toThrow(/listed 1 model for this account, none for display/);
    await expect(planModels('a', fakeFetch(() => json({ error: { message: 'Missing scope' } }, 403)).f)).rejects.toThrow('Could not list models (403: Missing scope).');
  });
});

// ------------------------------------------------------------ PlanSession

describe('PlanSession', () => {
  const fresh = (): TokenSet => ({ ...SET, access: 'live', expiresAt: Date.now() + 60 * 60_000 });

  it('hands out the current token while it is not near expiry', async () => {
    const { f, seen } = fakeFetch(() => json({}));
    const s = new PlanSession(fresh(), 'oaiapp_1', async () => {}, f);
    expect(await s.token()).toBe('live');
    expect(seen).toHaveLength(0);
  });

  it('refreshes within five minutes of expiry and persists before handing the token out', async () => {
    const order: string[] = [];
    const { f } = fakeFetch(() => { order.push('refresh'); return json({ access_token: 'a1', refresh_token: 'r1', expires_in: 3600 }); });
    const s = new PlanSession({ ...SET, expiresAt: Date.now() + 4 * 60_000 }, 'oaiapp_1', async (n) => { order.push(`persist ${n.access}`); }, f);
    const tok = await s.token();
    order.push(`use ${tok}`);
    expect(order).toEqual(['refresh', 'persist a1', 'use a1']);
    expect(s.set.refresh).toBe('r1');
  });

  it('does not use a token whose persist failed', async () => {
    const { f } = fakeFetch(() => json({ access_token: 'a1', refresh_token: 'r1', expires_in: 3600 }));
    const s = new PlanSession(SET, 'oaiapp_1', async () => { throw new Error('disk full'); }, f);
    await expect(s.token()).rejects.toThrow('disk full');
    expect(s.set).toBe(SET);
  });

  it('concurrent calls share one refresh: the rotating refresh token is spent once', async () => {
    const spent: string[] = [];
    let n = 0;
    const { f } = fakeFetch(async (_u, init) => {
      const rt = form(init).refresh_token!;
      if (spent.includes(rt)) return json({ error: 'refresh_token_reused' }, 400);
      spent.push(rt);
      await new Promise((r) => setTimeout(r, 10));
      n++;
      return json({ access_token: `a${n}`, refresh_token: `r${n}`, expires_in: 3600 });
    });
    const persisted: string[] = [];
    const s = new PlanSession(SET, 'oaiapp_1', async (x) => { persisted.push(x.refresh); }, f);
    const toks = await Promise.all([s.token(), s.token(), s.token()]);
    expect(toks).toEqual(['a1', 'a1', 'a1']);
    expect(spent).toEqual(['r0']);
    expect(persisted).toEqual(['r1']);
  });

  it('force refreshes a token that looks valid; a failed refresh does not block the next', async () => {
    let fail = true;
    const { f, seen } = fakeFetch((_u, init) => {
      if (fail) { fail = false; return json({}, 503); }
      return json({ access_token: `new-${form(init).refresh_token}`, refresh_token: 'r9', expires_in: 3600 });
    });
    const s = new PlanSession(fresh(), 'oaiapp_1', async () => {}, f);
    await expect(s.token(true)).rejects.toMatchObject({ kind: 'transient' });
    expect(await s.token(true)).toBe('new-r0');
    expect(await s.token()).toBe('new-r0');
    expect(seen).toHaveLength(2);
  });
});

describe('planFetch (the desktop bridge for the plan API)', () => {
  function withBridge(api: (req: { id: string; path: string; method: string; token: string; body?: string }, on: (ev: PlanApiEvent) => void) => Promise<{ status: number; headers: Record<string, string> }>) {
    const aborts: string[] = [];
    (globalThis as unknown as { window: unknown }).window = { wublChatGPT: { api, apiAbort: async (id: string) => { aborts.push(id); } } };
    return { aborts, done: () => { delete (globalThis as unknown as { window?: unknown }).window; } };
  }
  const enc = new TextEncoder();

  it('sends the path, method, token and body, and streams the reply back as a Response', async () => {
    let seen: { path: string; method: string; token: string; body?: string } | undefined;
    const b = withBridge(async (req, on) => {
      seen = req;
      setTimeout(() => { on({ type: 'chunk', data: enc.encode('data: {"a":') }); on({ type: 'chunk', data: enc.encode('1}\n\n') }); on({ type: 'end' }); }, 0);
      return { status: 200, headers: { 'content-type': 'text/event-stream' } };
    });
    try {
      const res = await planFetch(`${API}/responses`, { method: 'POST', headers: { Authorization: 'Bearer tok' }, body: '{"x":1}' });
      expect(seen).toMatchObject({ path: '/v1/responses', method: 'POST', token: 'tok', body: '{"x":1}' });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/event-stream');
      expect(await res.text()).toBe('data: {"a":1}\n\n');
    } finally { b.done(); }
  });

  it('Stop aborts the request in the main process and the stream ends as an AbortError', async () => {
    const b = withBridge(async (_req, on) => { on({ type: 'chunk', data: enc.encode('data: {}\n\n') }); return { status: 200, headers: {} }; });
    try {
      const ac = new AbortController();
      const res = await planFetch(`${API}/responses`, { method: 'POST', headers: { Authorization: 'Bearer t' }, body: '{}', signal: ac.signal });
      const reader = res.body!.getReader();
      expect((await reader.read()).done).toBe(false);
      ac.abort();
      await expect(reader.read()).rejects.toMatchObject({ name: 'AbortError' });
      expect(b.aborts).toHaveLength(1);
    } finally { b.done(); }
  });

  it('a request the main process could not make is a TypeError (a network failure), with its reason', async () => {
    const b = withBridge(async () => { throw new Error("Error invoking remote method 'chatgpt:api': Error: OpenAI request failed: net::ERR_NAME_NOT_RESOLVED"); });
    try {
      await expect(planFetch(`${API}/models`, { headers: { Authorization: 'Bearer t' } })).rejects.toThrow(new TypeError('OpenAI request failed: net::ERR_NAME_NOT_RESOLVED'));
    } finally { b.done(); }
  });
});
