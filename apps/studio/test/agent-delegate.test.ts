import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '../src/agent/connections.ts';
import type { Store } from '../src/state.svelte.ts';
import { knownModelInfo, capsFromInfo, capsOf, knownCaps, parseModelInfo, soundKindOf, rememberInfo, forgetInfo, canAgent, canSound } from '../src/agent/capabilities.ts';
import { LlmSoundProvider, readAudio, sniff } from '../src/sound/llm.ts';
import { feasibility } from '../src/sound/provider.ts';
import { normaliseBrief } from '../src/sound/brief.ts';

// Two tools: one reads, one writes a track. Writes are logged with their start and end, to see they never overlap.
const log: { name: string; track: number; at: number; end?: number }[] = [];
vi.mock('../src/agent/tools.ts', () => ({
  TOOLS: [
    { name: 'get_session', description: 'read', readOnly: true, inputSchema: { type: 'object', properties: {} } },
    { name: 'clip', description: 'write', inputSchema: { type: 'object', properties: {} } },
    { name: 'delegate', description: 'delegate', inputSchema: { type: 'object', properties: {} } },
  ],
  runTool: async (_s: unknown, name: string, input: { track?: number }) => {
    const e = { name, track: input.track ?? 0, at: performance.now() } as (typeof log)[number];
    log.push(e);
    await new Promise((r) => setTimeout(r, 20));
    e.end = performance.now();
    // A write offers an in-chat action (as a sound commission's approval does), to see it reach the chat agent.
    return { ok: true, result: { ok: true }, ...(name === 'clip' ? { actions: [{ type: 'test.action', ref: `t${input.track ?? 0}`, title: 'TEST', summary: 'offered by a sub-agent' }] } : {}) };
  },
}));
const { DelegateRun, membersOf, memberName, delegate, setDelegateHost, runs } = await import('../src/agent/delegate.ts');
const { offersOf } = await import('../src/chat-actions/registry.ts');

const OR = { id: 'google/lyria-3-clip-preview', architecture: { input_modalities: ['text', 'image'], output_modalities: ['text', 'audio'] }, supported_parameters: ['max_tokens', 'seed'], pricing: { prompt: '0', completion: '0', request: '0.04' }, description: '30 second duration clips are priced at $0.04 per clip. Lyria 3 is Google\'s family of music generation models' };
const VOICE = { id: 'openai/gpt-audio-mini', architecture: { input_modalities: ['text', 'audio'], output_modalities: ['text', 'audio'] }, supported_parameters: ['tools', 'seed'], pricing: { prompt: '0.0000006', audio_output: '0.0000024' } };
const TTS = { id: 'elevenlabs/eleven-v3', architecture: { input_modalities: ['text'], output_modalities: ['speech'] }, supported_parameters: [], pricing: { prompt: '0.00008' } };

const conn = (o: Partial<Connection>): Connection => ({ id: 'c1', name: 'openrouter', provider: 'openrouter', model: 'x', baseURL: '', effort: 'medium', color: '#3D7BFF', ...o });

describe('capabilities', () => {
  beforeEach(() => forgetInfo());

  it('reads what OpenRouter reports: music, a voice, speech, tools', () => {
    const lyria = parseModelInfo(OR)!, voice = parseModelInfo(VOICE)!, tts = parseModelInfo(TTS)!;
    expect(soundKindOf(lyria)).toBe('music');
    expect(soundKindOf(voice)).toBe('voice');
    expect(soundKindOf(tts)).toBe('speech');
    expect(capsFromInfo(lyria)).toMatchObject({ tools: 'no', music: 'yes', speaks: 'no', sees: 'yes' });
    expect(capsFromInfo(voice)).toMatchObject({ tools: 'yes', speaks: 'yes', hears: 'yes', music: 'no' });
    expect(lyria.price?.request).toBe(0.04);
    expect(parseModelInfo({ nope: 1 })).toBeNull();
  });

  it('reads Mistral\'s capability booleans, DeepSeek\'s modalities and OpenAI\'s audio models by name', () => {
    expect(soundKindOf(parseModelInfo({ id: 'voxtral-mini-tts', capabilities: { audio_speech: true, function_calling: false } }))).toBe('speech');
    expect(parseModelInfo({ id: 'mistral-large', capabilities: { function_calling: true, vision: true } })).toMatchObject({ tools: true, input: ['text', 'image'], output: ['text'] });
    expect(parseModelInfo({ id: 'deepseek-chat', input_modalities: ['text', 'image'], output_modalities: ['text'] })).toMatchObject({ input: ['text', 'image'], output: ['text'] });
    expect(soundKindOf(knownModelInfo('openai', 'gpt-audio-1.5'))).toBe('voice');
    expect(soundKindOf(knownModelInfo('openai', 'gpt-4o-mini-tts'))).toBe('speech');
    expect(knownModelInfo('openai', 'gpt-5')).toBeNull();
    expect(capsOf(conn({ provider: 'openai', model: 'gpt-audio-1.5' }), 'gpt-audio-1.5').caps).toMatchObject({ speaks: 'yes', tools: 'yes' });
  });

  it('keeps unknown as unknown, and the person\'s word over everything', () => {
    const c = conn({ provider: 'ollama', model: 'qwen3' });
    expect(capsOf(c, 'qwen3', null).caps).toEqual({ tools: 'unknown', sees: 'unknown', hears: 'unknown', speaks: 'no', music: 'no' });
    expect(capsOf({ ...c, caps: { tools: 'yes', hears: 'no' } }, 'qwen3', null).caps).toMatchObject({ tools: 'yes', hears: 'no' });
    expect(capsOf({ ...c, caps: { tools: 'yes' } }, 'qwen3', null).from.tools).toBe('set');
    expect(knownCaps('chatgpt-plan')).toMatchObject({ hears: 'no', speaks: 'no', music: 'no' });
  });

  it('reads a model listed by id only as unknown, not as unable', () => {
    rememberInfo('openai', '', [{ id: 'gpt-9', input: [], output: [], tools: null }, { id: 'gpt-6.3-astra', input: [], output: [], tools: null }]);
    const v = capsOf(conn({ provider: 'openai', model: 'gpt-9' }), 'gpt-9');
    expect(v.caps).toEqual({ tools: 'unknown', sees: 'unknown', hears: 'unknown', speaks: 'unknown', music: 'unknown' });
    expect(v.reported).toBe(false);
    // Known by name, even under an id-only entry kept from an earlier visit.
    expect(capsOf(conn({ provider: 'openai', model: 'gpt-6.3-astra' }), 'gpt-6.3-astra').caps).toMatchObject({ hears: 'yes', sees: 'yes', tools: 'yes', speaks: 'no' });
    expect(knownModelInfo('openai', 'gpt-6.2-astra')).toBeNull();
    expect(capsOf(conn({ provider: 'chatgpt-plan', model: 'gpt-6.3-astra' }), 'gpt-6.3-astra').caps.hears).toBe('no');
  });

  it('remembers reported models per provider and endpoint', () => {
    rememberInfo('openrouter', '', [parseModelInfo(OR)!]);
    const v = capsOf(conn({ model: OR.id }), OR.id);
    expect(v.reported).toBe(true);
    expect(canAgent(v.caps)).toBe(false);
    expect(canSound(v.caps)).toBe(true);
  });
});

describe('a connection model as a sound provider', () => {
  const sse = (chunks: string[]) => new Response(chunks.map((d) => `data: ${JSON.stringify({ choices: [{ delta: { audio: { data: d } } }] })}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });

  it('asks a voice model for streamed pcm16 and joins the chunks', async () => {
    const pcm = btoa(String.fromCharCode(1, 0, 2, 0)), pcm2 = btoa(String.fromCharCode(3, 0));
    const a = await readAudio(sse([pcm, pcm2]));
    expect([...a.bytes]).toEqual([1, 0, 2, 0, 3, 0]);
    expect(a.format).toBe('pcm_s16_24000_1');
  });

  it('reads Lyria\'s live shape: one streamed chunk holding an MP3', async () => {
    const mp3 = btoa(String.fromCharCode(0x49, 0x44, 0x33, 4, 0, 0, 0, 0));
    const res = new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: '<instrumental>', role: 'assistant' } }] })}\n\n: OPENROUTER PROCESSING\n\ndata: ${JSON.stringify({ choices: [{ delta: { content: '', role: 'assistant', audio: { data: mp3 } } }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    expect((await readAudio(res)).format).toBe('mp3');
  });

  it('reads a whole answer too, and sniffs a container', async () => {
    const wav = btoa('RIFF....WAVEfmt ');
    const a = await readAudio(new Response(JSON.stringify({ choices: [{ message: { audio: { data: wav } } }] }), { headers: { 'content-type': 'application/json' } }));
    expect(a.format).toBe('wav');
    expect(sniff(new Uint8Array([0x49, 0x44, 0x33, 4]))).toBe('mp3');
    await expect(readAudio(new Response(JSON.stringify({ choices: [{ message: { content: 'sorry' } }] })))).rejects.toThrow(/no audio/);
  });

  it('sends the documented request and keeps the key out of errors', async () => {
    const sent: { url: string; body: Record<string, unknown>; auth: string }[] = [];
    const f = async (url: string, init?: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init?.body)), auth: String((init?.headers as Record<string, string>).authorization) });
      return new Response('{"error":"bad key sk-or-SECRET123"}', { status: 401 });
    };
    const p = new LlmSoundProvider({ connection: 'c1', name: 'voice', kind: 'voice', info: parseModelInfo(VOICE)!, baseURL: 'https://openrouter.ai/api/v1', key: async () => 'sk-or-SECRET123', fetch: f });
    const req = { brief: normaliseBrief({ type: 'one-shot', description: 'breathy hey' }), prompt: 'breathy hey', negative: null, count: 2, duration_seconds: 0.6, seed: 7, idempotency_key: 'k' };
    const job = await p.submit(req);
    await new Promise((r) => setTimeout(r, 10));
    const st = await p.status(job.id);
    expect(st.state).toBe('failed');
    expect(st.error).not.toContain('SECRET123');
    expect(sent[0]!.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(sent[0]!.body).toMatchObject({ model: 'openai/gpt-audio-mini', stream: true, modalities: ['text', 'audio'], audio: { format: 'pcm16' } });
    expect(sent[0]!.auth).toBe('Bearer sk-or-SECRET123');
  });

  it('a music model is refused for drums before anything is sent', async () => {
    const p = new LlmSoundProvider({ connection: 'c2', name: 'lyria', kind: 'music', info: parseModelInfo(OR)!, baseURL: 'x', key: async () => '' });
    const caps = await p.capabilities();
    expect(feasibility(normaliseBrief({ type: 'percussion', description: 'kick' }), caps).blockers[0]).toMatch(/percussion is not something/);
    const loop = feasibility(normaliseBrief({ type: 'texture', description: 'vinyl crackle', duration_seconds: 8 }), caps);
    expect(loop.ok).toBe(true);
    expect(loop.items.find((i) => i.feature === 'duration')?.outcome).toBe('corrected-after');
    expect((await p.estimate({ count: 2, duration_seconds: 8 } as never)).cost).toBe(0.08);
  });
});

describe('delegation', () => {
  const store = { agentMode: 'assist', sound: null, undoCount: 0, takeDecisionsNote: () => { throw new Error('a sub-agent took the decisions note'); } } as unknown as Store;
  let replies: Record<string, unknown[]>;
  beforeEach(() => {
    log.length = 0;
    // Each model first writes its track, then answers.
    replies = {};
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { model: string; messages: { role: string }[] };
      const turn = body.messages.filter((m) => m.role === 'assistant').length;
      const track = Number(body.model.replace(/\D/g, '')) || 1;
      const msg = turn === 0 ? { content: null, tool_calls: [{ id: `t${track}`, type: 'function', function: { name: 'clip', arguments: JSON.stringify({ track: body.model.startsWith('steal') ? 1 : track }) } }] } : { content: `done on ${body.model}` };
      return new Response(JSON.stringify({ choices: [{ message: msg, finish_reason: turn === 0 ? 'tool_calls' : 'stop' }] }));
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const host = (members: ReturnType<typeof membersOf>, mode: 'own' | 'read' = 'own') => ({ members: () => members, team: () => ({ max: 4, mode }), open: async () => 'key', changed: () => {} });
  const caps = () => ({ tools: 'yes', sees: 'yes', hears: 'no', speaks: 'no', music: 'no' }) as const;
  const sound = () => null;

  it('lists the team: one member per model, sound-only models only with a sound kind', () => {
    const c = conn({ model: 'm1', subModels: ['m2'], roles: { sub: true } });
    const m = membersOf([c, conn({ id: 'c2', name: 'off', model: 'z' })], caps, sound);
    expect(m.map(memberName)).toEqual(['openrouter', 'openrouter · m2']);
    const lyria = membersOf([conn({ model: 'lyria', roles: { sub: true } })], () => ({ tools: 'no', sees: 'no', hears: 'no', speaks: 'no', music: 'yes' }), () => 'music');
    expect(lyria[0]!.sound).toBe('music');
    // A voice model that also calls tools (openai/gpt-audio) is still a sound commission, never a text agent.
    const voice = membersOf([conn({ model: 'openai/gpt-audio', roles: { sub: true } })], () => ({ tools: 'yes', sees: 'no', hears: 'yes', speaks: 'yes', music: 'no' }), () => 'voice');
    expect(voice[0]!.sound).toBe('voice');
    expect(soundKindOf(knownModelInfo('openrouter', 'openai/gpt-audio'))).toBe('voice');
    expect(membersOf([conn({ roles: { sub: true } })], () => ({ tools: 'no', sees: 'no', hears: 'no', speaks: 'no', music: 'no' }), sound)).toEqual([]);
  });

  it('runs sub-agents at once, one write at a time, and waits for a track another owns', async () => {
    const c = conn({ model: 'm1', subModels: ['m2', 'steal3'], roles: { sub: true } });
    const members = membersOf([c], caps, sound);
    const r = new DelegateRun(store, host(members), [
      { member: members[0]!, task: 'drums', tracks: [1] },
      { member: members[1]!, task: 'bass', tracks: [2] },
      { member: members[2]!, task: 'keys', tracks: [3] },
    ]);
    await r.run();
    expect(r.subs.map((s) => s.state)).toEqual(['done', 'done', 'done']);
    expect(r.subs[0]!.answer).toBe('done on m1');
    const writes = log.filter((e) => e.name === 'clip');
    expect(writes).toHaveLength(3);
    for (let i = 1; i < writes.length; i++) expect(writes[i]!.at).toBeGreaterThanOrEqual(writes[i - 1]!.end!);
    // "steal3" wrote track 1, which the drums sub-agent owned: it waited until that one had ended.
    const steal = writes.find((w) => w.track === 1 && w !== writes.find((x) => x.track === 1));
    expect(steal).toBeDefined();
  });

  it('read-only sub-agents get no tool that changes anything, and none may delegate', async () => {
    const c = conn({ model: 'm1', roles: { sub: true } });
    const members = membersOf([c], caps, sound);
    const seen: string[][] = [];
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      seen.push((JSON.parse(String(init.body)) as { tools: { function: { name: string } }[] }).tools.map((t) => t.function.name));
      return new Response(JSON.stringify({ choices: [{ message: { content: 'looked' }, finish_reason: 'stop' }] }));
    });
    await new DelegateRun(store, host(members, 'read'), [{ member: members[0]!, task: 'look', tracks: [] }]).run();
    expect(seen[0]).toEqual(['get_session']);
    await new DelegateRun(store, host(members, 'own'), [{ member: members[0]!, task: 'look', tracks: [] }]).run();
    expect(seen[1]).toEqual(['get_session', 'clip']);
  });

  it.each([
    ['read', 'read', 'clip', 'unavailable'],
    ['read', 'own', 'clip', 'unavailable'],
    ['own', 'own', 'delegate', 'unavailable'],
    ['own', 'read', 'clip', 'read-only'],
  ] as const)('checks the %s team tool list and the current %s setting before running %s', async (start, current, name, reason) => {
    const members = membersOf([conn({ model: 'm1', roles: { sub: true } })], caps, sound);
    let mode: 'own' | 'read' = start;
    const h = { ...host(members), team: () => ({ max: 1, mode }) };
    let step = 0;
    vi.stubGlobal('fetch', async () => {
      mode = current;
      const calls = ['get_session', name].map((tool, i) => ({
        id: 'tool' + i, type: 'function', function: { name: tool, arguments: '{}' },
      }));
      const reply = step++ === 0
        ? { message: { content: null, tool_calls: calls }, finish_reason: 'tool_calls' }
        : { message: { content: 'done' }, finish_reason: 'stop' };
      return Response.json({ choices: [reply] });
    });
    const run = new DelegateRun(store, h, [{ member: members[0]!, task: 'inspect', tracks: [] }]);
    await run.run();
    expect(log.map(entry => entry.name)).toEqual(['get_session']);
    expect(run.offers).toEqual([]);
    expect(run.subs[0]!.state).toBe('done');
    expect(run.subs[0]!.conv!.entries).toContainEqual(expect.objectContaining({
      kind: 'tool', name, done: true, error: expect.stringContaining(reason),
    }));
  });

  it('the tool answers with the team, refuses unknown members, and returns every task\'s outcome', async () => {
    const members = membersOf([conn({ model: 'm1', roles: { sub: true } })], caps, sound);
    setDelegateHost(host(members));
    const team = await delegate(store, { action: 'team' }) as { members: { name: string; role: string; can: string[] }[] };
    expect(team.members[0]).toMatchObject({ name: 'openrouter', role: 'agent', can: ['tools', 'sees'] });
    await expect(delegate(store, { tasks: [{ to: 'nobody', task: 'x' }] })).rejects.toThrow(/no team member "nobody"/);
    const out = await delegate(store, { tasks: [{ to: 'openrouter', task: 'drums', tracks: [1] }] }) as { tasks: { state: string; tools: string[] }[] };
    // What the sub-agent's calls offered rides on the delegate call's result, for the chat that asked; not in its JSON.
    expect(offersOf(out)?.map((a) => a.ref)).toEqual(['t1']);
    expect(JSON.stringify(out)).not.toContain('test.action');
    expect(out.tasks[0]).toMatchObject({ state: 'done', tools: ['clip'] });
    expect(runs[0]!.done).toBe(true);
    setDelegateHost(null);
  });
});
