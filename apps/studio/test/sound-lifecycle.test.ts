import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { emptyProject, type Project } from '@wubl/engine';
import { characterise } from '../src/analysis/sample.ts';
import { withSampler } from '../src/audio-clips.ts';
import { ensureOpen, library } from '../src/library.ts';
import { getSample, listSamples, putSample, resetSampleMemory, type SampleInfo } from '../src/samples.ts';
import { wavBytes } from '../src/sound/codec.ts';
import { LlmSoundProvider, readAudio } from '../src/sound/llm.ts';
import { SoundWork } from '../src/sound/studio.svelte.ts';
import type { Store } from '../src/state.svelte.ts';

const page = vi.hoisted(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('$state', <T>(x: T) => x);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, value: string) => values.set(k, value),
    removeItem: (k: string) => values.delete(k),
  });
  return { values, render: vi.fn() };
});

vi.mock('../src/ears.ts', () => ({ render: page.render }));
vi.mock('../src/persist.ts', async original => {
  const { memoryKV } = await import('../src/projects.ts');
  return { ...await original<typeof import('../src/persist.ts')>(), idbKV: memoryKV() };
});

afterEach(async () => {
  vi.restoreAllMocks();
  page.values.clear();
  page.render.mockReset();
  resetSampleMemory();
  for (const info of await library.list()) await library.remove(info.id);
});
afterAll(() => { vi.unstubAllGlobals(); });

function session() {
  const project = withSampler(emptyProject(), 0);
  const history: Project[] = [];
  const dropSample = vi.fn();
  let entries: SampleInfo[] = [];
  const audioWork = {
    info: (id: string) => entries.find(x => x.id === id),
    refreshSamples: async () => { entries = await listSamples(); },
    measure: async (id: string) => characterise((await getSample(id))!),
  };
  const store = Object.assign({} as Store, {
    agentMode: 'collaborate', project, historyProjects: () => history, audioWork, flash: vi.fn(),
    studio: { scheduler: { project }, dropSample },
  });
  return { store, history, dropSample, work: new SoundWork(store) };
}

async function generate(work: SoundWork, candidates = 1) {
  const { commission } = await work.commission({
    description: 'short bell', duration_seconds: 0.1, candidates, seed: 201,
  }, { actor: 'you', force: true });
  const result = await work.jobs.settle(commission.id, 5000);
  expect(result.status).toBe('ready');
  return result;
}

function songUsing(sample: string): Project {
  const song = withSampler(emptyProject(), 0);
  const keymap = { zones: [{ sample, root: 60, lo: 0, hi: 127, frames: 4800 }] };
  return { ...song, tracks: song.tracks.map((t, i) => i ? t : { ...t, instrument: { ...t.instrument!, keymap } }) };
}

it('keeps the sounds used by projects, versions, undo, variants and edits when rejecting a batch', async () => {
  const { store, history, dropSample, work } = session();
  const c = await generate(work, 7);
  const ids = c.candidates.map(x => x.id);
  const samples = c.candidates.map(x => x.sample!);
  const variant = { id: 'alternate', name: 'Alternate', by: 'you' as const, at: 1, project: songUsing(samples[1]!) };
  store.project = { ...songUsing(samples[0]!), context: { variants: [variant] } };
  history.push(songUsing(samples[2]!));
  const saved = await library.create(songUsing(samples[3]!));
  await library.saveVersion(saved.id, songUsing(samples[3]!));
  await library.save(saved.id, songUsing(samples[4]!));
  const source = (await getSample(samples[5]!))!;
  await putSample(source.slice(0, 2048), 'Trimmed bell', { editOf: { from: samples[5]!, how: 'trim' } });

  expect(await work.jobs.reject(ids)).toEqual({ rejected: ids.slice(-1), kept: ids.slice(0, -1) });
  expect(dropSample).toHaveBeenCalledExactlyOnceWith(samples[6]);
  expect(await getSample(samples[6]!)).toBeNull();
  for (const id of samples.slice(0, -1)) expect(work.sampleInfo(id)?.frames).toBe(4800);
});

it('preserves shared PCM after a duplicate delivery is rejected and its sibling is adopted', async () => {
  const { work, dropSample } = session();
  const a = (await generate(work)).candidates[0]!;
  const b = (await generate(work)).candidates[0]!;
  expect(a.sample).toBe(b.sample);
  expect((await work.jobs.reject([a.id])).kept).toEqual([a.id]);
  await work.adopt([b.id], 'Library bell');
  work.setSettings({ candidate_storage_mb: 0 });
  expect(await work.cleanup()).toEqual({ dropped: 0, freed: 0 });
  expect(work.sampleInfo(b.sample!)?.name).toBe('Library bell');
  expect(await getSample(b.sample!)).toHaveLength(9600);
  expect(dropSample).not.toHaveBeenCalled();
});

it('moves only commissions from the current unsaved session on the first save', async () => {
  const { work, store } = session();
  const old = await generate(work);
  const next = new SoundWork(store);
  const fresh = await generate(next);
  next.reveal(fresh.id);
  expect(next.focus).toBe(fresh.id);
  const project = await ensureOpen(store);
  expect(next.listFor().map(c => c.id)).toEqual([fresh.id]);
  const restored = new SoundWork(store);
  expect(restored.jobs.get(fresh.id)!.project).toBe(project.id);
  expect(restored.jobs.get(old.id)!.project).toBe('unsaved');
});

function model(id: string, respond: () => Promise<Response>, kind: 'music' | 'voice' = 'music') {
  return new LlmSoundProvider({
    connection: 'session', name: 'Session', kind, baseURL: 'https://sound.invalid', key: async () => '',
    info: { id, input: ['text'], output: ['audio'], tools: false }, fetch: respond,
  });
}

it('refreshes capabilities after a connection changes model without re-enabling a disabled provider', async () => {
  const { work } = session();
  const network = vi.fn<() => Promise<Response>>();
  const clip = model('music-clip', network);
  work.setConnectionProviders([clip]);
  const row = async () => (await work.providers()).find(p => p.id === clip.id);
  expect(await row()).toMatchObject({
    model: 'music-clip', kind: 'music', enabled: true, ready: false, capabilities: { max_duration_seconds: 30 },
  });
  work.setSettings({ allow_remote: true, enabled: { ...work.settings.enabled, [clip.id]: false } });
  work.setConnectionProviders([]);
  work.setConnectionProviders([model('song', network)]);
  expect(await row()).toMatchObject({
    model: 'song', enabled: false, ready: false, capabilities: { max_duration_seconds: 300 },
  });
  expect(network).not.toHaveBeenCalled();
});

function clicks(at: number[]) {
  const x = new Float32Array(24000);
  for (const start of at) for (let i = 0; i < 1800; i++) {
    x[start + i] = 0.5 * Math.sin(i * Math.PI / 24) * Math.exp(-i / 300);
  }
  return x;
}

function event(choice: object) {
  return 'data: ' + JSON.stringify({ choices: [choice] }) + '\r\n\r\n';
}

it('uses the final inline voice message, measures envelope preferences and compares transient offsets', async () => {
  const { work } = session();
  const candidate = clicks([2640, 10640, 20160]);
  const data = Buffer.from(wavBytes([candidate], 48000)).toString('base64');
  const message = { content: 'Finished: data:audio/wav;base64,' + data };
  const voice = model('vocals', async () => new Response(event({ message }) + 'data: [DONE]'), 'voice');
  work.setConnectionProviders([voice]);
  work.setSettings({ allow_remote: true });
  const { commission } = await work.commission({
    description: 'vocal clicks', candidates: 1, attack_ms: [100, 150], decay_ms: [10, 500], duration_seconds: 0.5,
  }, { actor: 'you', provider: voice.id, approved: true });
  const settled = await work.jobs.settle(commission.id, 5000);
  expect(settled.status).toBe('ready');
  const x = settled.candidates[0]!;
  expect(x.validation!.checks.attack).toMatchObject({ hard: false, verdict: 'fail' });
  expect(x.validation!.checks.decay!.hard).toBe(false);
  const reference = clicks([2400, 10160, 19200]);
  const original = Float32Array.from({ length: 48000 }, (_, i) => reference[i >> 1]!);
  const delivered = (await getSample(x.sample!))!;
  const render = { sampleRate: 48000, bars: [0, 24000], label: 'bar' };
  const lead = { name: 'Lead', chain: 0, pcm: original };
  page.render.mockResolvedValueOnce({ ...render, id: 'base', master: original, stems: [lead] })
    .mockResolvedValueOnce({
      ...render, id: 'layer', master: original.map((v, i) => v + delivered[i]!),
      stems: [lead, { name: 'Layer', chain: 1, pcm: delivered }],
    });
  const out = await work.compareInContext([x.id], {
    mode: 'layer', reference: 0, range: { kind: 'bars', from: 1, to: 1 }, gainDb: 0, loudnessMatch: false,
  });
  // The median of 5, 10 and 20 ms should be 10 ms.
  expect(out.results[0]!.rhythm).toMatchObject({ onsets: 3, median_offset_ms: 10 });
});

it('gives audio deltas precedence over the repeated full message and rejects a text-only stream', async () => {
  const parts = ['RI', 'FF'].map(x => event({ delta: { audio: { data: btoa(x) } } }));
  const fallback = event({ message: { content: 'data:audio/ogg;base64,' + btoa('OggS') } });
  const reply = await readAudio(new Response(parts.join(': ping\r\n\r\n') + fallback));
  expect(reply.format).toBe('wav');
  expect(new TextDecoder().decode(reply.bytes)).toBe('RIFF');
  const text = event({ message: { content: 'No sound.' } });
  await expect(readAudio(new Response(text))).rejects.toThrow(/no audio/);
});
