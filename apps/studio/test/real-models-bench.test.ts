// The real-model bench harness's pure parts (tests/bench/lib): tasks, scoring, cost accounting, reports, the skip path.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs without type declarations
import { BENCH_PROVIDERS, KEY_VARS, parseEnv, parseModels, redact, skipMessage } from '../../../tests/bench/lib/env.mjs';
// @ts-expect-error plain .mjs without type declarations
import { promptsFor, TASK_IDS, TASKS, validateTask, VARIANT_IDS, VARIANTS, SIXTEENTH, TICKS_PER_BAR } from '../../../tests/bench/lib/tasks.mjs';
// @ts-expect-error plain .mjs without type declarations
import { fromAnthropic, fromChat, parseReply, requestMedia, staleAfterRender, sumUsage, variantHonoured } from '../../../tests/bench/lib/usage.mjs';
// @ts-expect-error plain .mjs without type declarations
import { costOf, DEFAULT_PRICES, mergePrices, priceFor, uncachedCostOf } from '../../../tests/bench/lib/cost.mjs';
// @ts-expect-error plain .mjs without type declarations
import { scoreRun } from '../../../tests/bench/lib/score.mjs';
// @ts-expect-error plain .mjs without type declarations
import { buildReport, renderMarkdown, STUB_LABEL } from '../../../tests/bench/lib/report.mjs';
// @ts-expect-error plain .mjs without type declarations
import { stubReply, stubScript } from '../../../tests/bench/lib/stub.mjs';
import { PROVIDERS } from '../src/agent/providers.ts';
import * as studioUsage from '../src/agent/usage.ts';
import { PPQ, TICKS_PER_BAR as ENGINE_TPB } from '@wubl/engine';

const opts = { tasks: TASK_IDS, variants: VARIANT_IDS };

describe('env: who runs', () => {
  it('no keys: no targets, and the skip message names every key variable', () => {
    const cfg = parseEnv({}, opts);
    expect(cfg.targets).toEqual([]);
    expect(cfg.stub).toBe(false);
    const msg = skipMessage(cfg);
    expect(msg).toMatch(/^skipped: no provider keys \(set /);
    for (const k of ['ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY']) expect(msg).toContain(k);
    expect(msg).toContain('no browser was launched');
  });
  it('blank keys count as no keys; BENCH_MODELS without a key is mentioned, not run', () => {
    const cfg = parseEnv({ ANTHROPIC_API_KEY: '  ', BENCH_MODELS: 'openai:gpt-5' }, opts);
    expect(cfg.targets).toEqual([]);
    expect(skipMessage(cfg)).toContain('BENCH_MODELS names openai');
  });
  it('a key runs the default model; BENCH_MODELS picks models, splitting on the first colon only', () => {
    expect(parseEnv({ ANTHROPIC_API_KEY: 'sk-ant-x' }, opts).targets).toEqual([{ provider: 'anthropic', model: 'claude-opus-5-5', key: 'sk-ant-x', baseURL: '', api: 'anthropic' }]);
    expect(parseModels('openrouter:google/gemini-2.5-pro:free, anthropic:claude-sonnet-5-5')).toEqual([
      { provider: 'openrouter', model: 'google/gemini-2.5-pro:free' }, { provider: 'anthropic', model: 'claude-sonnet-5-5' },
    ]);
    const cfg = parseEnv({ OPENROUTER_API_KEY: 'sk-or-1', GEMINI_API_KEY: 'AIza1', BENCH_MODELS: 'openrouter:a/b,openrouter:c/d' }, opts);
    expect(cfg.targets.map((t: { provider: string; model: string }) => `${t.provider}:${t.model}`)).toEqual(['openrouter:a/b', 'openrouter:c/d', 'gemini:gemini-2.5-pro']);
  });
  it('rejects malformed BENCH_MODELS and unknown tasks/variants', () => {
    expect(() => parseModels('nomodel')).toThrow(/provider:model/);
    expect(() => parseModels('acme:x')).toThrow(/unknown provider/);
    expect(() => parseEnv({ BENCH_TASKS: 'bass,opera' }, opts)).toThrow(/opera/);
    expect(parseEnv({ BENCH_VARIANTS: 'audio' }, opts).variants).toEqual(['audio']);
  });
  it('stub mode targets both wire formats at the stub host, never a real one', () => {
    const cfg = parseEnv({ BENCH_STUB: '1' }, opts);
    expect(cfg.targets.map((t: { api: string }) => t.api)).toEqual(['anthropic', 'chat']);
    for (const t of cfg.targets) expect(t.baseURL).toMatch(/^https:\/\/stub\.wubl\.test/);
  });
  it('mirrors the studio provider table (endpoint, default model)', () => {
    for (const b of BENCH_PROVIDERS) {
      const p = PROVIDERS.find((x) => x.id === b.id)!;
      expect(p, b.id).toBeDefined();
      expect(b.baseURL).toBe(p.baseURL);
      expect(b.defaultModel).toBe(p.defaultModel);
    }
    expect(KEY_VARS).toContain('XAI_API_KEY');
    expect(BENCH_PROVIDERS.find((b) => b.id === 'ollama')?.keyless).toBe(PROVIDERS.find((p) => p.id === 'ollama')?.keyless);
  });
  it('ollama: OLLAMA_BASE_URL is the endpoint, never a key; local runs carry no key', () => {
    const cfg = parseEnv({ OLLAMA_BASE_URL: 'http://127.0.0.1:11434', BENCH_MODELS: 'ollama:qwen2.5-coder:7b' }, opts);
    expect(cfg.targets).toEqual([{ provider: 'ollama', model: 'qwen2.5-coder:7b', key: '', baseURL: 'http://127.0.0.1:11434/v1', api: 'chat', local: true }]);
    expect(parseEnv({ OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1/' }, opts).targets[0]).toMatchObject({ model: 'qwen3', baseURL: 'http://127.0.0.1:11434/v1' });
    expect(skipMessage(parseEnv({}, opts))).toContain('OLLAMA_BASE_URL');
  });
  it('redacts keys from text it keeps', () => {
    const key = 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV';
    const s = redact(`401: invalid x-api-key ${key}`, [key]);
    expect(s).not.toContain('ABCDEFGHIJKLMNOP');
    expect(redact('key AIzaSyA1234567890abcdefghijklmnop leaked', [])).not.toContain('567890abcdefghij');
  });
});

describe('tasks', () => {
  it('every task is valid, distinct and on its own starter track', () => {
    expect(TASKS.length).toBe(3);
    for (const t of TASKS) expect(validateTask(t), t.id).toEqual([]);
    expect(new Set(TASKS.map((t: { id: string }) => t.id)).size).toBe(3);
    expect(new Set(TASKS.map((t: { track: number }) => t.track)).size).toBe(3);
  });
  it('validateTask catches a broken definition', () => {
    expect(validateTask({ id: 'X y', track: 9, compose: 'short', refine: '', goals: {} }).length).toBeGreaterThanOrEqual(4);
  });
  it('prompts carry the variant instruction; the tick grid matches the engine', () => {
    for (const v of VARIANT_IDS) {
      const [a, b] = promptsFor(TASKS[0], v);
      expect(a).toContain(VARIANTS[v].instruction);
      expect(b).toContain(VARIANTS[v].instruction);
    }
    expect(VARIANTS.spectrogram.attach).toEqual(['spectrogram']);
    expect(() => promptsFor(TASKS[0], 'smell')).toThrow();
    expect(TICKS_PER_BAR).toBe(ENGINE_TPB);
    expect(SIXTEENTH).toBe(PPQ / 4);
  });
});

describe('usage and media from wire bodies', () => {
  const anth = { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 9000, cache_creation_input_tokens: 400 };
  const chat = { prompt_tokens: 5000, completion_tokens: 80, prompt_tokens_details: { cached_tokens: 4096, cache_write_tokens: 10 }, completion_tokens_details: { reasoning_tokens: 20 }, cost: 0.0123 };
  it('parses usage exactly as the studio does', () => {
    expect(fromAnthropic(anth)).toEqual(studioUsage.fromAnthropic(anth));
    expect(fromChat(chat)).toEqual(studioUsage.fromChat(chat));
    expect(fromChat({ prompt_tokens: 10, completion_tokens: 1, prompt_cache_hit_tokens: 7 })).toEqual(studioUsage.fromChat({ prompt_tokens: 10, completion_tokens: 1, prompt_cache_hit_tokens: 7 }));
    expect(fromAnthropic(null)).toBeNull();
  });
  it('reads tool calls from both formats', () => {
    expect(parseReply('anthropic', { content: [{ type: 'text', text: 'x' }, { type: 'tool_use', id: 'a', name: 'render_preview', input: { attach: ['audio'] } }], usage: anth }).calls).toEqual([{ name: 'render_preview', input: { attach: ['audio'] } }]);
    const r = parseReply('chat', { choices: [{ message: { content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'write_clip', arguments: '{"track":2}' } }, { id: 'd', type: 'function', function: { name: 'x', arguments: '{bad' } }] }, finish_reason: 'tool_calls' }], usage: chat });
    expect(r.calls).toEqual([{ name: 'write_clip', input: { track: 2 } }, { name: 'x', input: null }]);
    expect(r.usage.cacheRead).toBe(4096);
  });
  it('counts media the request carried', () => {
    const claude = { messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: [{ type: 'text', text: '{}' }, { type: 'image', source: {} }, { type: 'text', text: '(render: not sent, this model takes no audio)' }] }] }] };
    expect(requestMedia('anthropic', claude)).toEqual({ images: 1, audio: 0, audioWithheld: 1, imagesWithheld: 0 });
    const chatBody = { messages: [{ role: 'assistant', content: null }, { role: 'tool', content: '{}' }, { role: 'user', content: [{ type: 'text', text: 'Attached' }, { type: 'image_url', image_url: { url: 'data:' } }, { type: 'input_audio', input_audio: { data: '', format: 'wav' } }] }] };
    expect(requestMedia('chat', chatBody)).toEqual({ images: 1, audio: 1, audioWithheld: 0, imagesWithheld: 0 });
    // Media from an older turn (before the last assistant message) is not counted again.
    expect(requestMedia('chat', { messages: [...chatBody.messages, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'next' }] })).toEqual({ images: 0, audio: 0, audioWithheld: 0, imagesWithheld: 0 });
    // A text-only model gets notes in place of both kinds.
    const held = { messages: [{ role: 'assistant', content: null }, { role: 'tool', content: '{}' }, { role: 'user', content: 'The tools above made media that was not attached:\n(spectrogram: not sent, this model takes no images)\n(render: not sent, this model takes no audio)' }] };
    expect(requestMedia('chat', held)).toEqual({ images: 0, audio: 0, audioWithheld: 1, imagesWithheld: 1 });
  });
  it('variant followed, and a render made stale by a later edit', () => {
    const rp = (attach?: string[]) => ({ name: 'render_preview', input: attach ? { attach } : {} });
    expect(variantHonoured([rp(), { name: 'write_clip', input: {} }, rp()], [])).toBe(true);
    expect(variantHonoured([rp(['spectrogram']), rp()], ['spectrogram'])).toBe(false);
    expect(variantHonoured([{ name: 'write_clip', input: {} }], [])).toBe(false);
    expect(staleAfterRender([{ name: 'write_clip' }, { name: 'render_preview' }, { name: 'analyse_audio' }])).toBe(false);
    expect(staleAfterRender([{ name: 'render_preview' }, { name: 'set_track' }])).toBe(true);
    expect(staleAfterRender([{ name: 'set_track' }])).toBe(true);
  });
});

describe('cost', () => {
  const opus = DEFAULT_PRICES['anthropic:claude-opus-5-5'];
  it('bills uncached input, cache writes, cache reads and output each at their rate (no double count)', () => {
    // 1M prompt tokens in total: 100k uncached, 100k written, 800k read; 10k out.
    const t = sumUsage([{ usage: { input: 600_000, output: 5000, cacheRead: 400_000, cacheWrite: 100_000, reasoning: 0 } }, { usage: { input: 400_000, output: 5000, cacheRead: 400_000, cacheWrite: 0, reasoning: 0 } }]);
    expect(t).toMatchObject({ requests: 2, input: 1_000_000, cacheRead: 800_000, cacheWrite: 100_000, output: 10_000 });
    const c = costOf(t, opus);
    expect(c.source).toBe('estimated');
    expect(c.breakdown).toEqual({ input: 0.4, cacheWrite: 0.5, cacheRead: 0.16, output: 0.2 });
    expect(c.usd).toBeCloseTo(1.26, 6);
    expect(uncachedCostOf(t, opus)).toBeCloseTo(4.2, 6);
  });
  it('prefers a provider-reported charge; unknown models are unpriced, not guessed', () => {
    const t = sumUsage([{ usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, reasoning: 0, cost: 0.002 } }, { usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, reasoning: 0, cost: 0.003 } }]);
    expect(costOf(t, null)).toMatchObject({ usd: 0.005, source: 'reported' });
    expect(costOf(sumUsage([{ usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, reasoning: 0 } }]), priceFor(DEFAULT_PRICES, 'gemini', 'gemini-2.5-pro'))).toEqual({ usd: null, source: 'unpriced', breakdown: null });
    // A request without usage: the reported sum is partial, so it is not used as the run's cost.
    expect(costOf(sumUsage([{ usage: null }, { usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, reasoning: 0, cost: 1 } }]), null).source).toBe('unpriced');
  });
  it('a price file extends and overrides the table', () => {
    const p = mergePrices(DEFAULT_PRICES, { 'openai:gpt-5': { input: 1, output: 8, cacheRead: 0.1 } });
    expect(priceFor(p, 'openai', 'gpt-5')).toEqual({ input: 1, output: 8, cacheRead: 0.1, cacheWrite: 1 });
    expect(() => mergePrices({}, { x: { input: 1 } })).toThrow(/output/);
  });
});

describe('scoring', () => {
  const [bass, drums, pad] = ['bass', 'drums', 'pad'].map((id) => TASKS.find((t: { id: string }) => t.id === id));
  const ears = (o: object = {}) => ({ lufs: -14, truePeak: -1.5, centroid: 400, bands: { sub: -9, bass: -3, air: -30 }, perBarLufs: [-14, -14.4, -13.8, -14.1], ...o });
  const n = (tick: number, pitch: number, dur = 960) => ({ tick, dur, pitch, vel: 0.8 });
  const bassLine = [0, 1, 2, 3].flatMap((b) => [n(b * 3840, 33), n(b * 3840 + 1920, 40)]);
  it('bass: all met; then a hot, sub-heavy render loses three criteria', () => {
    const good = scoreRun(bass, { compose: { notes: bassLine, ears: ears() }, refine: { notes: bassLine, ears: ears() } });
    expect(good).toMatchObject({ score: 1, met: 6, of: 6, stale: false });
    const hot = scoreRun(bass, { refine: { notes: bassLine, ears: ears({ truePeak: 0.3, lufs: -6, bands: { sub: -2, bass: -4 } }) } });
    expect(hot.criteria.filter((c: { ok: boolean }) => !c.ok).map((c: { id: string }) => c.id)).toEqual(['true_peak', 'lufs', 'sub_vs_bass']);
    expect(hot.score).toBe(0.5);
  });
  it('bass: notes out of key and no render are scored as misses, with a reason', () => {
    const r = scoreRun(bass, { refine: { notes: bassLine.map((x) => ({ ...x, pitch: 34 })), ears: null }, staleRefine: true });
    expect(r.criteria.find((c: { id: string }) => c.id === 'in_key').ok).toBe(false);
    expect(r.criteria.find((c: { id: string }) => c.id === 'lufs').note).toMatch(/no render_preview/);
    expect(r.stale).toBe(true);
    expect(scoreRun(bass, {}).score).toBe(0);
  });
  it('drums: off-grid hits and uneven bars fail', () => {
    const groove = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((b) => [n(b * 960, 36 + (b % 2)), n(b * 960 + 480, 38)]);
    expect(scoreRun(drums, { refine: { notes: groove, ears: ears() } }).score).toBe(1);
    const loose = scoreRun(drums, { refine: { notes: groove.map((x, i) => (i === 3 ? { ...x, tick: x.tick + 37 } : x)), ears: ears({ perBarLufs: [-12, -16] }) } });
    expect(loose.criteria.filter((c: { ok: boolean }) => !c.ok).map((c: { id: string }) => c.id)).toEqual(['on_grid', 'bar_spread']);
    expect(SIXTEENTH).toBe(240);
  });
  it('pad: brightness is judged against the compose render', () => {
    const chords = [0, 1, 2, 3].flatMap((b) => [57, 60, 64].map((p) => n(b * 3840, p, 3840)));
    const before = ears({ centroid: 500, bands: { air: -30 } });
    expect(scoreRun(pad, { compose: { notes: chords, ears: before }, refine: { notes: chords, ears: ears({ centroid: 700, bands: { air: -27 } }) } }).score).toBe(1);
    const dull = scoreRun(pad, { compose: { notes: chords, ears: before }, refine: { notes: chords, ears: ears({ centroid: 550, bands: { air: -29.5 } }) } });
    expect(dull.criteria.filter((c: { ok: boolean }) => !c.ok).map((c: { id: string }) => c.id)).toEqual(['brighter', 'more_air']);
    const noBase = scoreRun(pad, { refine: { notes: chords, ears: ears() } });
    expect(noBase.criteria.find((c: { id: string }) => c.id === 'brighter').note).toMatch(/compose turn/);
  });
  it('a silent render meets no comparison (no NaN or -Infinity passes)', () => {
    const silent = ears({ lufs: -Infinity, truePeak: -Infinity, centroid: 0, bands: { sub: -Infinity, bass: -Infinity, air: -Infinity }, perBarLufs: [] });
    const b = scoreRun(bass, { refine: { notes: bassLine, ears: silent } });
    expect(b.criteria.find((c: { id: string }) => c.id === 'sub_vs_bass')).toMatchObject({ ok: false, note: /silent/ });
    const p = scoreRun(pad, { compose: { notes: [], ears: silent }, refine: { notes: [], ears: silent } });
    expect(p.criteria.find((c: { id: string }) => c.id === 'brighter').ok).toBe(false);
  });
});

describe('report', () => {
  const run = (o: object = {}) => ({
    order: 1, repeat: 1, task: 'bass', variant: 'spectrogram', provider: 'anthropic', model: 'claude-opus-5-5', ok: true, error: null, ms: 42_000,
    tokens: { input: 50_000, output: 2000, cacheRead: 40_000, cacheWrite: 6000, reasoning: 0, unknown: 0 }, toolCalls: 6, renders: 2, variantHonoured: true,
    media: { images: 2, audio: 0, audioWithheld: 0 }, providerErrors: [], cost: { usd: 0.0743, source: 'estimated' }, uncachedUsd: 0.24,
    score: { score: 0.83, met: 5, of: 6, stale: false, criteria: [{ id: 'lufs', ok: false, value: -8.2, target: '-18..-10 LUFS' }] }, ...o,
  });
  it('a skipped report says no run happened and holds no results', () => {
    const rep = buildReport({ startedAt: '2026-12-15T00:00:00Z', finishedAt: '2026-12-15T00:00:00Z', skipped: 'skipped: no provider keys (set X)', tasks: TASK_IDS, variants: VARIANT_IDS });
    expect(rep).toMatchObject({ kind: 'wubl-real-model-bench', ran: false, runs: [], summary: [], stub: false });
    const md = renderMarkdown(rep);
    expect(md).toContain('**No run happened.**');
    expect(md).toContain('There are no results in this report.');
    expect(md).not.toContain('## Summary');
    expect(JSON.parse(JSON.stringify(rep))).toEqual(rep);
  });
  it('renders runs, a summary per provider/model/variant, and criteria', () => {
    const rep = buildReport({ startedAt: 's', finishedAt: 'f', targets: [{ provider: 'anthropic', model: 'claude-opus-5-5', key: 'sk-ant-secret' }], tasks: ['bass'], variants: ['spectrogram'], runs: [run(), run({ order: 2, ok: false, error: 'API error 529', score: null, variantHonoured: false, providerErrors: [{ status: 529, message: 'overloaded' }] })] });
    expect(JSON.stringify(rep)).not.toContain('sk-ant-secret');
    expect(rep.summary).toHaveLength(1);
    expect(rep.summary[0]).toMatchObject({ runs: 2, failed: 1, meanScore: 0.83, cacheReadShare: 0.8, meanCostUsd: 0.0743, honoured: 1, mediaDelivered: 1 });
    const md = renderMarkdown(rep);
    expect(md).toContain('| anthropic | claude-opus-5-5 | spectrogram | 2 | 1 | 0.83 | 50000 | 2000 | 80% | $0.074 |');
    expect(md).toContain('0.83 (5/6)');
    expect(md).toContain('529: overloaded');
    expect(md).toContain('missed lufs = -8.2');
    expect(md).not.toContain(STUB_LABEL);
  });
  it('a stub report is labelled as not a measurement, in JSON and markdown', () => {
    const rep = buildReport({ startedAt: 's', finishedAt: 'f', stub: true, runs: [run({ model: 'stub-claude', cost: { usd: null, source: 'unpriced' } })] });
    expect(rep.label).toBe(STUB_LABEL);
    expect(renderMarkdown(rep)).toContain('Not a measurement.');
    expect(renderMarkdown(rep)).toContain('unpriced');
  });
});

describe('stub (self-test only)', () => {
  it('scripts every task and answers in both formats with cache usage', () => {
    for (const id of TASK_IDS) expect(stubScript(id, ['audio'])[0].at(-1)).toEqual(['render_preview', { range: { scene: 1 }, attach: ['audio'] }]);
    const q = [['write_clip', { track: 2 }]];
    const st = {};
    const a1 = stubReply('anthropic', { model: 'm', messages: [{ role: 'user', content: 'x'.repeat(20000) }] }, q, st);
    expect(parseReply('anthropic', a1).calls[0].name).toBe('write_clip');
    const a2 = stubReply('anthropic', { model: 'm', messages: [{ role: 'user', content: 'x'.repeat(20000) }] }, q, st);
    expect(a2.stop_reason).toBe('end_turn');
    expect(fromAnthropic(a1.usage).cacheWrite).toBeGreaterThan(0);
    expect(fromAnthropic(a2.usage).cacheRead).toBeGreaterThan(0);
    const c = stubReply('chat', { model: 'm', messages: [] }, [['render_preview', {}]], {});
    expect(parseReply('chat', c).calls).toEqual([{ name: 'render_preview', input: {} }]);
  });
});
