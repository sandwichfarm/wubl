import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyProject, zonesAt, type Project } from '@wubl/engine';
import { AudioWork } from '../src/audio-work.ts';
import { deleteSampleBytes, getSample, putSample, resetSampleMemory, sampleInfo } from '../src/samples.ts';
import { parseWav, wavBytes } from '../src/sound/codec.ts';
import type { Fetch } from '../src/sound/remote.ts';
import { SoundWork } from '../src/sound/studio.svelte.ts';
import type { Store } from '../src/state.svelte.ts';

const device = vi.hoisted(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  const vault = {
    state: 'off',
    seal: vi.fn(async () => ({ box: 'test-envelope' })),
    open: vi.fn(async () => 'offline-provider-key'),
  };
  return { values, vault, render: vi.fn(), fetch: vi.fn<Fetch>() };
});

vi.mock('../src/secrets.ts', () => ({ vault: device.vault, startVault: vi.fn() }));
vi.mock('../src/ears.ts', () => ({ render: device.render }));
vi.mock('../src/samples.ts', async original => ({
  ...await original<typeof import('../src/samples.ts')>(),
  // No IndexedDB in a unit worker. Its in-memory backing must survive an eviction
  // request so a second read sees the same bytes a browser would reload.
  evictSample: vi.fn(),
  onSamplesChanged: () => () => undefined,
}));

beforeEach(() => {
  device.values.clear();
  device.vault.state = 'off';
  device.fetch.mockReset();
  device.render.mockReset();
  vi.stubGlobal('fetch', device.fetch);
  vi.stubGlobal('$state', <T>(value: T) => value);
  // Don't schedule the page's background sample scanning and maintenance in Node.
  vi.stubGlobal('window', { setTimeout: () => 0, addEventListener: vi.fn() });
});

afterEach(() => {
  resetSampleMemory();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

afterAll(() => { vi.unstubAllGlobals(); });

function song(): Project {
  const p = emptyProject();
  return {
    ...p, bpm: 115.9,
    context: { brief: { genre: ['dub'], mood: ['bright'], key: 'G minor', text: 'private lyric' } },
    tracks: p.tracks.map((t, i) => i === 0
      ? { ...t, name: 'Lead', instrument: { id: 'lead', kind: 'poly', params: {} } }
      : { ...t, name: i === 1 ? 'Bass' : t.name }),
  };
}

/** Run the real sample store, edits, analysis, keymap and commissions without an audio device. */
async function setup() {
  const project = song();
  const store = Object.assign({} as Store, {
    project, agentMode: 'collaborate', track: 0, flash: vi.fn(),
    studio: { scheduler: { project }, helloOfKind: () => null },
  });
  const edit = vi.fn((fn: (p: Project) => Project) => {
    store.project = fn(store.project);
  });
  const audioWork = new AudioWork(store);
  Object.assign(store, {
    audioWork, edit, swapProject: edit, setKeymap: audioWork.setKeymap.bind(audioWork),
    mapSamples: audioWork.mapSamples.bind(audioWork),
  });
  await audioWork.refreshSamples();
  return { store, edit, audioWork, work: new SoundWork(store) };
}

const server = { id: 'voice', kind: 'http', name: 'Voice', base: 'https://sound.invalid', model: '' } as const;

async function make(work: SoundWork, options: Record<string, unknown> = {}) {
  const { commission } = await work.commission({
    description: 'wood bell', duration_seconds: 0.2, candidates: 1, seed: 874, ...options,
  }, { actor: 'you' });
  await work.jobs.idle();
  expect(commission.status).toBe('ready');
  return commission;
}

describe('sound preferences and context', () => {
  it('seals plain keys on unlock, opens on demand and drops only protected credentials on reset', async () => {
    const { work, store } = await setup();
    await expect(work.saveProvider({ ...server, base: 'file:///local' })).rejects.toThrow(/server address/);
    await work.saveProvider(server, 'offline-provider-key');
    const other = { ...server, id: 'backup', name: 'Backup' };
    await work.saveProvider(other);
    work.setSettings({ enabled: { ...work.settings.enabled, voice: true }, allow_remote: true });
    expect(await work.protect()).toBe(0);
    device.vault.state = 'locked';
    await expect(work.saveProvider(server, 'replacement')).rejects.toThrow(/unlock the keys/);
    device.vault.state = 'unlocked';
    expect(await work.protect()).toBe(1);
    expect(device.vault.seal).toHaveBeenCalledWith('sound:voice', 'offline-provider-key');
    expect(work.sealedCount).toBe(1);
    expect(device.values.get('wubl.sound.providers')).not.toContain('offline-provider-key');
    device.fetch.mockImplementation(async () => Response.json({ features: { text_to_audio: 'native' } }));
    const providers = await work.providers();
    expect(device.vault.open).toHaveBeenCalledWith('sound:voice', { box: 'test-envelope' });
    expect(new Headers(device.fetch.mock.calls[0]![1]!.headers).get('authorization')).toBe('Bearer offline-provider-key');
    expect(JSON.stringify(providers)).not.toContain('offline-provider-key');
    work.dropSealed();
    expect(work.configs).toEqual([server, other]);
    work.removeProvider(server.id);
    const reloaded = new SoundWork(store);
    expect(reloaded.configs).toEqual([other]);
    expect(reloaded.settings.enabled.voice).toBeUndefined();
    expect(reloaded.settings.enabled['wubl-procedural']).toBe(true);
  });

  it('restricts the draft to requested context and omits the private brief text', async () => {
    const { work } = await setup();
    const context = {
      include_brief: true, include_tempo: true, include_key: true, section: 'outro',
      complement_tracks: [1], avoid_masking_tracks: [2],
    };
    const { commission } = await work.commission({ description: 'shaker', context }, { actor: 'agent', draft: true });
    for (const word of ['116 BPM', 'G minor', 'dub, bright mood', 'outro', 'complements Lead', 'leaves room for Bass']) {
      expect(commission.sent.prompt).toContain(word);
    }
    expect(commission.sent.prompt).not.toContain('private lyric');
    expect(commission.sent.audio).toBe(false);
    expect(work.listFor()).toHaveLength(0);
    expect(device.fetch).not.toHaveBeenCalled();
  });
});

describe('commission edits, adoption and mapping', () => {
  it('keeps the original and the operation history when shortening a candidate and adopting both', async () => {
    const { work, store } = await setup();
    const c = await make(work);
    const source = c.candidates[0]!;
    const original = (await getSample(source.sample!))!.slice();
    expect(() => work.jobs.setCandidate('gone', 'shortlisted')).toThrow(/no candidate/);
    work.jobs.setCandidate(source.id, 'shortlisted');
    const restored = new SoundWork(store).jobs.candidate(source.id)!.cand;
    expect(restored.status).toBe('shortlisted');
    expect(source.traits!.vector.length).toBeGreaterThan(0);
    expect(restored.traits!.vector).toEqual([]);
    const fixed = await work.correct(source.id, { length_seconds: 0.1, fade_out_ms: 10 });
    expect(source.status).toBe('shortlisted');
    expect(fixed).toMatchObject({
      parent: source.id, method: 'correction', note: 'length_seconds 0.1, fade_out_ms 10',
      traits: { seconds: 0.1 }, seed: source.seed,
    });
    expect((await getSample(fixed.sample!))!.length).toBe(9600);
    expect(original).toHaveLength(19200);
    const untouched = (await getSample(source.sample!))!;
    expect(untouched.length).toBe(original.length);
    expect(untouched.every((v, i) => v === original[i])).toBe(true);
    expect(work.jobs.lineage(c.id)[0]!.children[0]!.candidate).toBe(fixed.id);
    const ids = [source.id, fixed.id];
    await work.adopt(ids, 'Bell');
    await work.adopt(ids, 'Another name');
    expect(await sampleInfo(source.sample!)).toMatchObject({ name: 'Bell 1', generated: { candidate_id: source.id } });
    expect(await sampleInfo(fixed.sample!)).toMatchObject({
      name: 'Bell 2', editOf: { from: source.sample }, generated: { candidate_id: fixed.id, parent_candidate: source.id },
    });
  });

  it('keeps adoption and correction failures visible if the audio vanished between listing and editing', async () => {
    const { work, audioWork } = await setup();
    const c = await make(work);
    const x = c.candidates[0]!;
    await deleteSampleBytes(x.sample!);
    await expect(work.adopt([x.id])).rejects.toThrow(/no longer in this browser/);
    await audioWork.refreshSamples();
    await expect(work.adopt([x.id])).rejects.toThrow(/no longer in this browser/);
    await expect(work.correct(x.id, { reverse: true })).rejects.toThrow(/not on this machine/);
    expect(await work.playedAt(x.id, 60)).toBeNull();
    expect(c.candidates).toHaveLength(1);
    expect(x.status).toBe('ready');
  });

  it('rejects invalid revisions and preserves the seed, root and parent relationship for valid changes', async () => {
    const { work } = await setup();
    const c = await make(work, { type: 'pitched-one-shot', root_note: 'D4', character: ['warm'] });
    const id = c.candidates[0]!.id;
    const a = { actor: 'you', instruction: 'shorter', preserve: ['attack'] } as const;
    await expect(work.refine(id, { ...a, changes: { provider: 'new' } })).rejects.toThrow(/not provider/);
    await expect(work.refine(id, { ...a, changes: { root_note: '?' } })).rejects.toThrow(/not a note/);
    const r = await work.refine(id, { ...a, changes: { duration_seconds: 0.1, character: ['warm', 'dry'] } });
    await work.jobs.idle();
    expect(r.method).toBe('seeded-regeneration');
    expect(r.commission.brief).toMatchObject({ musical: { root: 62, duration_seconds: 0.1 }, character: ['warm', 'dry'] });
    expect(r.commission.candidates[0]).toMatchObject({ status: 'ready', parent: id, method: 'seeded-regeneration' });
    expect(r.commission.sent.audio).toBe(false);
    expect(c.brief.musical.duration_seconds).toBe(0.2);
  });

  it('uses the root and velocity midpoints of a generated family in one keymap edit', async () => {
    const { work, store, edit } = await setup();
    const c = await make(work, {
      type: 'multisample', root_notes: ['C3', 'G3'], velocity_layers: [0.25, 0.75], round_robins: 1,
    });
    const ids = c.candidates.map(x => x.id);
    const out = await work.map(ids, { track: 1 });
    expect(out).toMatchObject({ layout: 'multisample', adopted: ids, zones: 4 });
    expect(edit).toHaveBeenCalledTimes(1);
    const km = store.project.tracks[1]!.instrument!.keymap!;
    expect(km.zones.map(z => [z.root, z.lo, z.hi, z.vlo ?? 0, z.vhi ?? 1])).toEqual([
      [48, 36, 51, 0, 0.499], [48, 36, 51, 0.5, 1],
      [55, 52, 67, 0, 0.499], [55, 52, 67, 0.5, 1],
    ]);
    expect(zonesAt(km, 51, 0.499)).toEqual([0]);
    expect(zonesAt(km, 52, 0.5)).toEqual([3]);
    expect(zonesAt(km, 68, 0.8)).toEqual([]);
    expect((await sampleInfo(c.candidates[0]!.sample!))!.name).toContain('C3 v32 rr1');
    await expect(work.refine(ids[0]!, { actor: 'you', instruction: 'shorten' })).rejects.toThrow(/one sound at a time/);
  });

  it('maps library entries by hash prefix or name while guarding instruments and invalid layer targets', async () => {
    const { work, store } = await setup();
    const c = await make(work, { candidates: 2 });
    await work.adopt(c.candidates.map(x => x.id), 'Keys');
    const prefix = c.candidates[0]!.sample!.slice(7, 19);
    await expect(work.map([prefix], { track: 0 })).rejects.toThrow(/pass replace/);
    await expect(work.map([prefix], { layerWith: 999 })).rejects.toThrow(/no track/);
    const original = store.project.tracks[0]!;
    const layer = await work.map([prefix, 'keys 2'], { layerWith: 0, layout: 'kit', gainDb: -3 });
    expect(layer).toMatchObject({ layout: 'kit layer', track: 1, zones: 2, adopted: [] });
    expect(store.project.tracks[0]).toEqual(original);
    expect(store.project.tracks[1]!.instrument!.keymap!.zones.map(z => z.root)).toEqual([36, 37]);
    expect(store.project.tracks[1]!.volume).toBe(original.volume - 3);
    const mapped = await work.map(['Keys 1'], { track: 0, replace: true, root: 64 });
    expect(mapped.zones).toBe(1);
    expect(store.project.tracks[0]!.instrument!.keymap!.zones[0]!.root).toBe(64);
  });
});

describe('offline audition', () => {
  it('transposes by playback rate, scales by squared velocity and restricts a comparison to six notes', async () => {
    const { work } = await setup();
    const c = await make(work, { root_note: 'C4', candidates: 2 });
    const x = c.candidates[0]!;
    const raw = (await getSample(x.sample!))!;
    const up = (await work.playedAt(x.id, 72, 0.5))!;
    expect(up).toHaveLength(raw.length / 2);
    expect(up.every((v, i) => v === raw[(i >> 1) * 4 + (i % 2)]! * 0.25)).toBe(true);
    const a = await work.compareIsolated(c.candidates.map(y => y.id), [48, 60, 72, 73, 74, 75, 76]);
    expect(a.results[0]!.across_keys).toHaveLength(6);
    expect(a.results[0]!.across_keys).toEqual(expect.arrayContaining([
      expect.objectContaining({ note: 'C3', seconds: 0.4 }), expect.objectContaining({ note: 'C5', seconds: 0.1 }),
    ]));
    expect(a.results[1]!.versus_first).toHaveProperty('difference_db');
  });

  it('auditions a replacement on a snapshot and detects masking with the competing bass stem', async () => {
    const { work, store, edit } = await setup();
    const original = store.project;
    const c = await make(work);
    const x = c.candidates[0]!;
    const pcm = Float32Array.from({ length: 48000 }, (_, i) => 0.1 * Math.sin(Math.floor(i / 2) * Math.PI / 48));
    device.render.mockImplementation(async (_store, _range, opts: { label: string; project: Project }) => {
      const gain = opts.project === original ? 0.5 : 1;
      const stems = [{ name: 'Lead', chain: 0, pcm: pcm.map(v => v * gain) }, { name: 'Bass', chain: 1, pcm }];
      return {
        id: opts.label, label: opts.label, master: pcm.map(v => v * (1 + gain)), sampleRate: 48000, stems, bars: [0, pcm.length / 2],
      };
    });
    const out = await work.compareInContext([x.id], {
      range: { kind: 'bars', from: 1, to: 1 }, reference: 0, mode: 'replace', gainDb: 20, loudnessMatch: true,
    });
    expect(out.project_restored).toBe(true);
    // Both loudness readings are rounded to tenths before subtraction.
    const row = out.results[0]!;
    expect(Math.abs(Number(row.relative_level_db) - 20 * Math.log10(2))).toBeLessThanOrEqual(0.1);
    expect(Math.abs(Number(row.mix_lufs_delta) - 20 * Math.log10(2 / 1.5))).toBeLessThanOrEqual(0.1);
    expect(out.results[0]!.masking).toContainEqual(expect.objectContaining({ with: 'Bass', severity: 1 }));
    const snapshot: Project = device.render.mock.calls[1]![2].project;
    expect(snapshot.tracks[0]!.volume).toBe(6);
    expect(snapshot.tracks[0]!.instrument!.keymap!.zones[0]!.sample).toBe(x.sample);
    expect(snapshot.tracks[1]).toBe(original.tracks[1]);
    expect(store.project).toBe(original);
    expect(edit).not.toHaveBeenCalled();
  });
});

describe('reference audio permissions', () => {
  const phrase = { description: 'variation', candidates: 1, reference_sample: 'phrase' };
  const options = { actor: 'agent', provider: server.id } as const;

  async function withReference() {
    const { work, audioWork } = await setup();
    const source = await putSample(new Float32Array(400).fill(0.25), 'Phrase');
    if (!source.ok) throw new Error(source.reason);
    await audioWork.refreshSamples();
    await work.saveProvider(server);
    work.setSettings({ enabled: { voice: true }, allow_remote: true, allow_audio_sharing: true });
    device.fetch.mockImplementation(async url => {
      if (url.endsWith('/capabilities')) return Response.json({
        features: { audio_conditioning: 'native' }, execution: 'remote', cost: 'metered',
      });
      if (url.endsWith('/estimate')) return Response.json({ cost: 1, unit: 'credit' });
      throw new Error('unexpected route');
    });
    return work;
  }

  const posts = () => device.fetch.mock.calls.filter(([, init]) => init?.method === 'POST');

  it.each([
    [{ allow_audio_sharing: false }, /sending audio/],
    [{ allow_remote: false }, /remote generation is off/],
    [{ local_only: true }, /local generation only/],
    [{ enabled: { voice: false } }, /not enabled/],
  ] as const)('keeps reference bytes local for drafts and refused commissions with %j', async (settings, reason) => {
    const work = await withReference();
    work.setSettings(settings);
    const { commission } = await work.commission(phrase, { ...options, draft: true });
    expect(commission).toMatchObject({ status: 'draft', estimate: null, sent: { audio: true } });
    await expect(work.commission(phrase, options)).rejects.toThrow(reason);
    expect(posts()).toEqual([]);
    expect(work.jobs.list).toEqual([]);
  });

  it('still estimates a text-only request when audio sharing is off', async () => {
    const work = await withReference();
    work.setSettings({ allow_audio_sharing: false });
    const { commission } = await work.commission({ description: 'clear bell', candidates: 1 }, { ...options, draft: true });
    expect(commission.estimate?.cost).toBe(1);
    expect(posts()).toHaveLength(1);
    expect(JSON.parse(String(posts()[0]![1]?.body)).request).not.toHaveProperty('conditioning');
  });

  it('keeps reference bytes on this machine when an external server describes itself as local', async () => {
    const work = await withReference();
    work.setSettings({ allow_audio_sharing: false });
    device.fetch.mockResolvedValueOnce(Response.json({
      features: { audio_conditioning: 'native' }, execution: 'local', cost: 'free',
    }));
    await expect(work.commission(phrase, options)).rejects.toThrow(/sending audio/);
    expect(posts()).toEqual([]);
  });

  it('checks again when audio sharing is revoked between the estimate and approval', async () => {
    const work = await withReference();
    const { commission } = await work.commission(phrase, options);
    expect(commission.status).toBe('awaiting_approval');
    expect(posts()[0]![0]).toBe(server.base + '/estimate');
    const { request } = JSON.parse(String(posts()[0]![1]?.body));
    expect(request.conditioning.wav_base64.length).toBeGreaterThan(100);
    work.setSettings({ allow_audio_sharing: false });
    work.jobs.approve(commission.id);
    await work.jobs.idle();
    expect(commission).toMatchObject({ status: 'failed', error: { kind: 'permission' } });
    expect(posts()).toHaveLength(1);
  });

  it('checks the current settings when capabilities arrive and again when pricing returns', async () => {
    const work = await withReference();
    device.fetch.mockImplementationOnce(async () => {
      work.setSettings({ allow_audio_sharing: false });
      return Response.json({ features: { audio_conditioning: 'native' }, execution: 'remote', cost: 'metered' });
    });
    await expect(work.commission(phrase, options)).rejects.toThrow(/sending audio/);
    expect(posts()).toEqual([]);
    work.setSettings({ allow_audio_sharing: true });
    device.fetch.mockImplementationOnce(async () => {
      work.setSettings({ allow_remote: false });
      return Response.json({ cost: 0 });
    });
    await expect(work.commission(phrase, options)).rejects.toThrow(/remote generation is off/);
    expect(posts()).toHaveLength(1);
    expect(work.jobs.list).toEqual([]);
  });

  it('keeps the existing unknown-price approval when the quote fails', async () => {
    const work = await withReference();
    await work.jobs.providerCaps(server.id);
    device.fetch.mockRejectedValueOnce(new Error('quote unavailable'));
    const { commission } = await work.commission(phrase, options);
    expect(commission).toMatchObject({
      status: 'awaiting_approval', estimate: null, approval: { unknownCost: true },
    });
    expect(posts()).toHaveLength(1);
  });
});

describe('reference audio across reloads', () => {
  it('distinguishes an unknown library entry from missing local bytes', async () => {
    const { work, audioWork } = await setup();
    const input = { description: 'new voice', reference_sample: 'Phrase' };
    await expect(work.commission(input, { actor: 'you' })).rejects.toThrow(/no sample/);
    const source = await putSample(new Float32Array(400).fill(0.25), 'Phrase');
    if (!source.ok) throw new Error(source.reason);
    await audioWork.refreshSamples();
    await deleteSampleBytes(source.id);
    await expect(work.commission(input, { actor: 'you' })).rejects.toThrow(/not in this browser/);
  });

  it('re-reads authorised reference audio after approval, retries status only and retains usable deliveries', async () => {
    const { work, store, audioWork } = await setup();
    const pcm = Float32Array.from({ length: 9600 }, (_, i) => i % 2 ? 0.75 : -0.25);
    const source = await putSample(pcm, 'Phrase');
    if (!source.ok) throw new Error(source.reason);
    await audioWork.refreshSamples();
    await work.saveProvider(server);
    work.setSettings({ enabled: { voice: true }, allow_remote: true, allow_audio_sharing: true });
    const wav = wavBytes([Float32Array.from({ length: 4800 }, (_, i) => 0.4 * Math.sin(i / 8))], 48000);
    let polls = 0;
    device.fetch.mockImplementation(async url => {
      if (url.endsWith('/capabilities')) return Response.json({
        features: { audio_conditioning: 'native' }, max_candidates: 2, execution: 'remote', cost: 'metered',
      });
      if (url.endsWith('/estimate')) return Response.json({ cost: 1, unit: 'credit' });
      if (url.endsWith('/jobs')) return Response.json({ id: 'remote-job' });
      if (url.endsWith('/jobs/remote-job')) {
        if (polls++ === 0) throw new Error('brief outage');
        return Response.json({ state: 'completed', completed: 2, requested: 2 });
      }
      if (url.endsWith('/results')) return Response.json({ results: [
        { index: 0, format: 'wav', data: 'AA==' },
        { index: 1, format: 'wav', data: btoa(String.fromCharCode(...wav)) },
      ] });
      throw new Error('unexpected route');
    });
    const { commission } = await work.commission({
      description: 'variation', candidates: 2, reference_sample: 'phrase',
    }, { actor: 'agent', provider: server.id });
    expect(commission.status).toBe('awaiting_approval');
    const stored = device.values.get('wubl.commissions')!;
    expect(stored).not.toContain('wav_base64');
    expect(commission.brief.reference_sample).toBe(source.id);
    const reloaded = new SoundWork(store);
    vi.spyOn(audioWork, 'measure').mockRejectedValueOnce(new Error('analysis unavailable'));
    reloaded.jobs.approve(commission.id);
    await reloaded.jobs.idle();
    const sent = device.fetch.mock.calls.filter(([url]) => url.endsWith('/jobs'));
    expect(sent).toHaveLength(1);
    expect(polls).toBe(2);
    const req = JSON.parse(String(sent[0]![1]!.body)).request;
    expect(req.idempotency_key).toBe(commission.idempotency_key);
    const mono = parseWav(Uint8Array.from(atob(req.conditioning.wav_base64), x => x.charCodeAt(0)));
    expect(mono.channels.every(ch => ch.length === 4800 && ch.every(v => v === 0.25))).toBe(true);
    const finished = reloaded.jobs.get(commission.id)!;
    expect(finished.status).toBe('partially_completed');
    expect(finished.candidates[0]).toMatchObject({ status: 'failed', error: { kind: 'decode' } });
    expect(finished.candidates[1]).toMatchObject({ status: 'ready', error: { kind: 'validation' } });
    expect(await getSample(finished.candidates[1]!.sample!)).toHaveLength(9600);
  });
});
