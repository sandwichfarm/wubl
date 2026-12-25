import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toAnthropic, toChat, pendingMedia, type Turn } from '../src/agent/history.ts';
import { accepts, forgetRefused, refusedKinds, rememberRefused, withheldNote } from '../src/agent/media.ts';
import type { Connection } from '../src/agent/connections.ts';
import type { Store } from '../src/state.svelte.ts';

// The tool loop with one tool that returns a spectrogram and a render, as render_preview does with attach.
vi.mock('../src/agent/tools.ts', () => ({
  TOOLS: [{ name: 'render_preview', description: 'render', readOnly: true, inputSchema: { type: 'object', properties: {} } }],
  runTool: async () => ({
    ok: true, result: { lufs: -14 },
    media: [
      { type: 'image', mime: 'image/png', data: 'UE5H', caption: 'spectrogram of scene 1' },
      { type: 'audio', mime: 'audio/wav', data: 'UklGRg', caption: 'render of scene 1' },
    ],
  }),
}));
const { Conversation } = await import('../src/agent/claude.ts');

const MEDIA_TURNS: Turn[] = [
  { role: 'user', text: 'render it' },
  { role: 'assistant', text: '', calls: [{ id: 'r1', name: 'render_preview', input: { attach: ['spectrogram', 'audio'] } }] },
  { role: 'tool', results: [{ id: 'r1', content: '{"lufs":-14}', media: [
    { type: 'image', mime: 'image/png', data: 'UE5H', caption: 'spectrogram of scene 1' },
    { type: 'audio', mime: 'audio/wav', data: 'UklGRg', caption: 'render of scene 1' },
  ] }] },
];

beforeEach(() => forgetRefused());

describe('which media a model may be sent', () => {
  it('knows Claude reads images and cannot hear, and sends the rest until refused', () => {
    expect(accepts('anthropic', '', 'claude-opus-5-5')).toEqual({ image: true, audio: false });
    expect(accepts('deepseek', '', 'deepseek-chat')).toEqual({ image: true, audio: true });
    expect(accepts('ollama', '', 'qwen2.5:7b')).toEqual({ image: true, audio: true });
  });

  it('remembers a refusal for that provider, endpoint and model only', () => {
    rememberRefused('ollama', 'http://127.0.0.1:11434/v1', 'qwen2.5:7b', ['image', 'audio']);
    expect(accepts('ollama', 'http://127.0.0.1:11434/v1', 'qwen2.5:7b')).toEqual({ image: false, audio: false });
    expect(accepts('ollama', 'http://127.0.0.1:11434/v1', 'llava')).toEqual({ image: true, audio: true });
    expect(accepts('ollama', '', 'qwen2.5:7b')).toEqual({ image: true, audio: true });
  });

  it('lets the connection setting decide over what is known or learned', () => {
    rememberRefused('ollama', '', 'm', ['image']);
    expect(accepts('ollama', '', 'm', 'all')).toEqual({ image: true, audio: true });
    expect(accepts('anthropic', '', 'claude-opus-5-5', 'none')).toEqual({ image: false, audio: false });
    expect(accepts('openai', '', 'gpt-5', 'images')).toEqual({ image: true, audio: false });
  });

  it('reads a media refusal from the error, only for kinds the request carried', () => {
    const both = new Set(['image', 'audio'] as const);
    const ollama = { status: 400, message: '400: Multimodal data provided, but model does not support multimodal requests' };
    expect(refusedKinds(ollama, both)).toEqual(new Set(['image', 'audio']));
    expect(refusedKinds(ollama, new Set(['image'] as const))).toEqual(new Set(['image']));
    expect(refusedKinds({ status: 404, message: 'No endpoints found that support image input' }, both)).toEqual(new Set(['image']));
    expect(refusedKinds({ status: 400, message: 'this model does not accept input_audio' }, both)).toEqual(new Set(['audio']));
    expect(refusedKinds({ status: 400, message: "'messages.3' : for 'role:user' the following must be satisfied[('messages.3.content' : value must be a string)]" }, both)).toEqual(new Set(['image', 'audio']));
    // Not a media refusal, nothing carried, or a status where sending again without media would not help.
    expect(refusedKinds({ status: 400, message: 'context length exceeded' }, both)).toBeNull();
    expect(refusedKinds(ollama, new Set())).toBeNull();
    expect(refusedKinds({ status: 400, message: 'tool analyse_audio: arguments must be sent immediately' }, both)).toBeNull();
    expect(refusedKinds({ status: 429, message: 'image rate limit' }, both)).toBeNull();
    expect(refusedKinds({ status: 500, message: 'image decoder crashed' }, both)).toBeNull();
    expect(refusedKinds({ message: 'network: image' }, both)).toBeNull();
  });
});

describe('media in the request', () => {
  it('sends chat models every kind by default, as before', () => {
    const last = toChat(MEDIA_TURNS).at(-1)!;
    expect(last.role).toBe('user');
    expect((last.content as { type: string }[]).map((p) => p.type)).toEqual(['text', 'image_url', 'input_audio']);
  });

  it('names refused media in text, in place of the parts', () => {
    const text = toChat(MEDIA_TURNS, { image: false, audio: false }).at(-1)!;
    expect(text).toEqual({ role: 'user', content: 'The tools above made media that was not attached:\n(spectrogram of scene 1: not sent, this model takes no images)\n(render of scene 1: not sent, this model takes no audio)' });
    const images = toChat(MEDIA_TURNS, { image: true, audio: false }).at(-1)!;
    expect(images.content).toEqual([
      { type: 'text', text: 'Attached by the tools above: spectrogram of scene 1\n(render of scene 1: not sent, this model takes no audio)' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,UE5H' } },
    ]);
    expect(JSON.stringify(toChat(MEDIA_TURNS, { image: false, audio: false }))).not.toMatch(/image_url|input_audio/);
  });

  it('keeps Claude’s note for audio word for word, and notes images the same way when they are off', () => {
    const block = (ok?: { image: boolean; audio: boolean }) => ((toAnthropic(MEDIA_TURNS, ok).at(-1)!.content as { content: { type: string; text?: string }[] }[])[0]!.content);
    expect(block()).toEqual([
      { type: 'text', text: '{"lufs":-14}' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'UE5H' } },
      { type: 'text', text: 'spectrogram of scene 1' },
      { type: 'text', text: '(render of scene 1: not sent, this model takes no audio)' },
    ]);
    expect(block({ image: false, audio: false }).map((b) => b.text)).toEqual(['{"lufs":-14}', withheldNote('image', 'spectrogram of scene 1'), withheldNote('audio', 'render of scene 1')]);
  });

  it('knows which kinds the next request would carry', () => {
    expect(pendingMedia(MEDIA_TURNS)).toEqual(new Set(['image', 'audio']));
    expect(pendingMedia([...MEDIA_TURNS, { role: 'assistant', text: 'ok', calls: [] }])).toEqual(new Set());
  });
});

describe('a model that refuses media (Ollama, text-only)', () => {
  const conn: Connection = { id: 'c', name: 'ollama', provider: 'ollama', model: 'qwen2.5:7b', baseURL: 'http://127.0.0.1:11434/v1', effort: 'medium', color: '#fff' };
  const store = { takeDecisionsNote: () => null, undoCount: 0, agentMode: 'collaborate' } as unknown as Store;
  let bodies: { messages: { role: string; content: unknown }[] }[];
  const reply = (message: object) => new Response(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2 } }), { status: 200 });
  const refuse = () => new Response(JSON.stringify({ error: { message: 'Multimodal data provided, but model does not support multimodal requests' } }), { status: 400 });
  const hasMedia = (b: { messages: { content: unknown }[] }) => /image_url|input_audio/.test(JSON.stringify(b.messages));

  beforeEach(() => { bodies = []; });
  afterEach(() => vi.unstubAllGlobals());

  it('sends the request once more with text notes, carries on, and does not send media again this session', async () => {
    const answers = [
      () => reply({ content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'render_preview', arguments: '{}' } }] }),
      refuse,
      () => reply({ content: null, tool_calls: [{ id: 't2', type: 'function', function: { name: 'render_preview', arguments: '{}' } }] }),
      () => reply({ content: 'Rendered twice.' }),
    ];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return answers[bodies.length - 1]!();
    }));
    const c = new Conversation(store, { id: 'x', title: '', connection: null, project: null, projectName: '', created: 0, updated: 0, used: 0, pinned: false, messages: 0, bytes: 0, search: '' }, null, () => {});
    await c.send('render it', conn, '');

    expect(bodies).toHaveLength(4);
    expect(hasMedia(bodies[1]!)).toBe(true);
    // The refused request, sent again: same messages, notes in place of the media.
    expect(hasMedia(bodies[2]!)).toBe(false);
    expect(bodies[2]!.messages.slice(0, -1)).toEqual(bodies[1]!.messages.slice(0, -1));
    expect(bodies[2]!.messages.at(-1)!.content).toMatch(/spectrogram of scene 1: not sent, this model takes no images[\s\S]*render of scene 1: not sent, this model takes no audio/);
    // Remembered: the next render's media is not sent at all.
    expect(hasMedia(bodies[3]!)).toBe(false);
    expect(c.entries.filter((e) => e.kind === 'error')).toEqual([]);
    expect(c.entries.filter((e) => e.kind === 'note').map((e) => (e as { text: string }).text)).toEqual([
      'qwen2.5:7b refused images and audio · sent again with a text note in place',
      'images and audio not sent: qwen2.5:7b takes none · described in text instead',
    ]);
    expect(c.entries.at(-1)).toEqual({ kind: 'text', text: 'Rendered twice.' });
  });

  it('ends the turn as before on an error that is not about media', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return bodies.length === 1
        ? reply({ content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'render_preview', arguments: '{}' } }] })
        : new Response(JSON.stringify({ error: { message: 'context length exceeded' } }), { status: 400 });
    }));
    const c = new Conversation(store, { id: 'y', title: '', connection: null, project: null, projectName: '', created: 0, updated: 0, used: 0, pinned: false, messages: 0, bytes: 0, search: '' }, null, () => {});
    await c.send('render it', conn, '');
    expect(bodies).toHaveLength(2);
    expect(c.entries.at(-1)).toMatchObject({ kind: 'error' });
    expect(accepts('ollama', conn.baseURL, 'qwen2.5:7b')).toEqual({ image: true, audio: true });
  });

  it('forgets nothing and notes nothing when the request without media fails too', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return bodies.length === 1
        ? reply({ content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'render_preview', arguments: '{}' } }] })
        : new Response(JSON.stringify({ error: { message: 'bad image tag in message 3' } }), { status: 400 });
    }));
    const c = new Conversation(store, { id: 'z', title: '', connection: null, project: null, projectName: '', created: 0, updated: 0, used: 0, pinned: false, messages: 0, bytes: 0, search: '' }, null, () => {});
    await c.send('render it', conn, '');
    expect(bodies).toHaveLength(3);
    // Only the kind the error named was taken out of the resend.
    expect(JSON.stringify(bodies[2]!.messages)).not.toMatch(/image_url/);
    expect(JSON.stringify(bodies[2]!.messages)).toMatch(/input_audio/);
    expect(c.entries.filter((e) => e.kind === 'note')).toEqual([]);
    expect(c.entries.at(-1)).toMatchObject({ kind: 'error' });
    expect(accepts('ollama', conn.baseURL, 'qwen2.5:7b')).toEqual({ image: true, audio: true });
  });
});

describe('audio attachments with API keys', () => {
  const conn: Connection = { id: 'o', name: 'openai', provider: 'openai', model: 'gpt-6.3-astra', baseURL: '', effort: 'medium', color: '#fff' };
  const store = { takeDecisionsNote: () => null, undoCount: 0, agentMode: 'collaborate' } as unknown as Store;
  const meta = (id: string) => ({ id, title: '', connection: null, project: null, projectName: '', created: 0, updated: 0, used: 0, pinned: false, messages: 0, bytes: 0, search: '' });
  const chatReply = (message: object) => new Response(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }] }), { status: 200 });
  const render = () => chatReply({ content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'render_preview', arguments: '{}' } }] });
  const heard = () => new Response([
    { type: 'response.output_item.done', item: { type: 'message', id: 'm', content: [{ type: 'output_text', text: 'I hear it.' }] } },
    { type: 'response.completed', response: { model: 'gpt-6.3-astra' } },
  ].map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 });
  let sent: { url: string; body: string }[];
  const run = async (id: string, answers: (() => Response)[], connection: Connection = conn) => {
    sent = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => { sent.push({ url, body: String(init.body) }); return answers[sent.length - 1]!(); }));
    const c = new Conversation(store, meta(id), null, () => {});
    await c.send('listen', connection, 'sk-test');
    return c;
  };
  beforeEach(() => forgetRefused());
  afterEach(() => { vi.unstubAllGlobals(); forgetRefused(); });

  it('sends a render to the Responses API as input_audio, and everything else to chat completions', async () => {
    const c = await run('h1', [render, heard]);
    expect(sent.map((s) => s.url)).toEqual(['https://api.openai.com/v1/chat/completions', 'https://api.openai.com/v1/responses']);
    const parts = JSON.parse(sent[1]!.body).input.at(-1).content as { type: string; audio_url?: string }[];
    expect(parts.find((p) => p.type === 'input_audio')?.audio_url).toMatch(/^data:audio\/wav;base64,./);
    expect(c.entries.at(-1)).toEqual({ kind: 'text', text: 'I hear it.' });
  });

  it('falls back to a note in place of the audio when it is refused', async () => {
    const c = await run('h2', [render, () => new Response(JSON.stringify({ error: { code: 'invalid_value', message: 'audio is not supported' } }), { status: 400 }), () => chatReply({ content: 'From the numbers.' })]);
    expect(sent[2]!.url).toMatch(/chat\/completions$/);
    expect(sent[2]!.body).not.toMatch(/input_audio/);
    expect(accepts('openai', '', 'gpt-6.3-astra').audio).toBe(false);
    expect(c.entries.at(-1)).toEqual({ kind: 'text', text: 'From the numbers.' });
  });

  it('reports a refused key as a key problem, not a ChatGPT plan one', async () => {
    const c = await run('h3', [render, () => new Response(JSON.stringify({ error: { code: 'invalid_api_key', message: 'Incorrect API key' } }), { status: 401 })]);
    expect(c.entries.at(-1)).toMatchObject({ kind: 'error', text: expect.stringMatching(/refused the API key/) });
  });

  it('keeps an access error without a provider code and leaves audio enabled', async () => {
    const c = await run('h4', [render, () => Response.json({ detail: 'workspace suspended' }, { status: 403 })]);
    expect(c.entries.at(-1)).toMatchObject({ kind: 'error', text: expect.stringMatching(/refused the API key.*workspace suspended/) });
    expect(sent).toHaveLength(2);
    expect(accepts(conn.provider, conn.baseURL, conn.model).audio).toBe(true);
  });

  it('sends Claude the spectrogram and a note in place of the audio through the Messages API', async () => {
    const claude: Connection = { ...conn, id: 'a', name: 'Claude', provider: 'anthropic', model: 'claude-sonnet-4-6', baseURL: 'https://agent.invalid' };
    const reply = (stop_reason: string, content: object[]) => () => Response.json({
      type: 'message', role: 'assistant', id: 'msg_' + stop_reason, model: claude.model, content,
      stop_reason, stop_sequence: null, usage: { input_tokens: 40, output_tokens: 8 },
    });
    const c = await run('claude', [
      reply('tool_use', [{ type: 'tool_use', id: 'call1', name: 'render_preview', input: {} }]),
      reply('end_turn', [{ type: 'text', text: 'The mix peaks below zero.' }]),
    ], claude);
    expect(c.entries.at(-1)).toEqual({ kind: 'text', text: 'The mix peaks below zero.' });
    expect(c.requests.map(x => x.usage?.input)).toEqual([40, 40]);
    expect(sent[1]!.body).toContain('UE5H');
    expect(sent[1]!.body).toContain('this model takes no audio');
    expect(sent[1]!.body).not.toContain('UklGRg');
  });
});
