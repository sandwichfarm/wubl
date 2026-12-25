import { afterEach, expect, it, vi } from 'vitest';
import { emptyArrangement, TICKS_PER_BAR } from '@wubl/engine';
import { sampleId, stretch } from '@wubl/engine/audio';
import { newAudioClip, withSampler, withStretched } from '../src/audio-clips.ts';
import { bounceTracks, RenderError } from '../src/audio/render-watch.ts';
import * as worker from '../src/audio/stretcher.ts';
import { getSample, listSamples, putSample, resetSampleMemory } from '../src/samples.ts';
import { song } from './agent-session.ts';
import { tone } from './fixtures-samples.ts';

vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: () => null }));

afterEach(() => {
  vi.useRealTimers();
  resetSampleMemory();
});

async function saved(pcm: Float32Array, name = 'Phrase') {
  const put = await putSample(pcm, name);
  if (!put.ok) throw new Error(put.reason);
  return put.info;
}

it('reports an undecodable import by name and leaves the selected slot and sample store alone', async () => {
  const store = song();
  vi.stubGlobal('OfflineAudioContext', class {
    async decodeAudioData() { throw new DOMException('bad header', 'EncodingError'); }
  });
  const result = await store.audioWork.importSample({ name: 'broken.flac', bytes: new ArrayBuffer(16) });
  expect(result).toEqual({ ok: false, reason: 'broken.flac: not an audio file this browser can decode' });
  expect(store.project.tracks[0]!.slots[0]).toBeNull();
  expect(await listSamples()).toEqual([]);
});

it('normalises a trimmed region by either channel, caps boost and refuses silent and removed clips', async () => {
  const store = song();
  const work = store.audioWork;
  const pcm = new Float32Array(4000);
  pcm[0] = 1;
  pcm[401] = -0.5;
  pcm[2300] = 0.001;
  const sample = (await saved(pcm)).id;
  const region = (start: number) => newAudioClip('LOOP', { sample, start, frames: 500, gain: 0, bpm: 120 }, 120);
  store.project = withSampler(store.project, 0);
  store.setClip(0, 0, region(100));
  expect(await work.normaliseClip(0, 0)).toEqual({ ok: true, gain: 6 });
  expect(store.project.tracks[0]!.slots[0]!.audio).toMatchObject({ gain: 6, start: 100, frames: 500 });
  expect(await work.deleteSample(sample)).toEqual({ ok: false, reason: 'LOOP uses this sample' });
  store.setClip(0, 0, region(1000));
  expect(await work.normaliseClip(0, 0)).toEqual({ ok: true, gain: 24 });
  store.setClip(0, 0, region(1500));
  expect(await work.normaliseClip(0, 0)).toMatchObject({ ok: false, reason: 'the region is silent' });
  store.setClip(0, 0, region(100));
  const pending = work.normaliseClip(0, 0);
  store.setClip(0, 0, null);
  expect(await pending).toEqual({ ok: false, reason: 'the clip is gone' });
  expect(store.project.tracks[0]!.slots[0]).toBeNull();
});

it('installs an edited copy in the chosen slot and invalidates the previous tempo render', async () => {
  const store = song();
  const source = await saved(tone(220, 0.2));
  const copy = await saved(tone(220, 0.3));
  await store.audioWork.refreshSamples();
  const clip = newAudioClip('LOOP', {
    sample: source.id, start: 100, frames: 4800, gain: -3, bpm: 120, warp: true,
  }, store.project.bpm);
  store.project = withSampler(store.project, 0);
  store.setClip(0, 0, withStretched(clip, copy.id, store.project.bpm));
  const result = await store.audioWork.editSample(source.id, { length_seconds: 0.05 }, { into: { track: 0, slot: 0 } });
  if (!result.ok) throw new Error(result.reason);
  expect(result.id).not.toBe(source.id);
  const audio = store.project.tracks[0]!.slots[0]!.audio!;
  expect(audio).toMatchObject({ sample: result.id, start: 0, frames: 2400, gain: -3 });
  expect(audio.stretched).toBeUndefined();
  expect(result.info.editOf?.from).toBe(source.id);
  expect(await getSample(source.id)).toHaveLength(19200);
});

it('appends a sample to a keymap and protects mapped bytes against deletion', async () => {
  const store = song();
  const work = store.audioWork;
  const first = await saved(tone(220, 0.1));
  const next = await saved(tone(440, 0.1));
  await work.refreshSamples();
  expect(await work.mapSamples(1, [first.id], 'single', { root: 57 })).toMatchObject({ ok: true, sampler: 'add' });
  const added = await work.mapSamples(1, [next.id], 'single', { root: 69, add: true });
  if (!added.ok) throw new Error(added.reason);
  expect(added.keymap.zones.map(z => [z.sample, z.root])).toEqual([[first.id, 57], [next.id, 69]]);
  expect(await work.deleteSample(first.id)).toMatchObject({ ok: false, reason: expect.stringMatching(/keymap/) });
  expect(await work.mapSamples(1, ['sha256:' + '0'.repeat(64)], 'single')).toMatchObject({
    ok: false, reason: expect.stringContaining('no sample'),
  });
  expect(store.project.tracks[1]!.instrument!.keymap!.zones).toHaveLength(2);
});

it('suppresses repeat stretch failures, retries at a new tempo and forgets superseded render bytes', async () => {
  const store = song();
  const work = store.audioWork;
  const info = await saved(tone(440, 0.2));
  await work.refreshSamples();
  const dropSample = vi.fn();
  Object.assign(store.studio, { dropSample });
  const clip = newAudioClip('Phrase', {
    sample: info.id, start: 0, frames: info.frames, bpm: 120, gain: 0, warp: true,
  }, 100);
  store.project = { ...withSampler(store.project, 0), bpm: 100 };
  store.setClip(0, 0, clip);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  Object.assign(window, { setTimeout });
  const render = vi.spyOn(worker, 'stretchPcm').mockRejectedValueOnce(new Error('worker stopped'))
    .mockImplementation(async (source, ratio) => {
      const pcm = stretch(source, ratio);
      return { pcm, id: await sampleId(pcm) };
    });
  const scheduled = () => {
    vi.advanceTimersByTime(400);
    return work.stretching(clip.id);
  };
  work.projectChanged();
  expect(await scheduled()).toMatchObject({ ok: false, reason: 'worker stopped' });
  work.projectChanged();
  expect(scheduled()).toBeNull();
  expect(render).toHaveBeenCalledOnce();
  store.project = { ...store.project, bpm: 80 };
  work.projectChanged();
  const pending = scheduled();
  store.project = { ...store.project, bpm: 90 };
  expect(await pending).toMatchObject({ ok: false, superseded: true });
  const ready = await scheduled();
  if (!ready?.ok) throw new Error('latest tempo was not rendered');
  expect(ready.bpm).toBe(90);
  expect(store.project.tracks[0]!.slots[0]!.audio!.stretched).toEqual({ sample: ready.sample, bpm: 90 });
  store.project = { ...store.project, bpm: 96 };
  expect(await work.stretchClip(0, 0)).toMatchObject({ ok: true, bpm: 96 });
  expect(dropSample).toHaveBeenCalledWith(ready.sample);
  expect(await getSample(ready.sample)).toBeNull();
  expect(await getSample(info.id)).toHaveLength(19200);
});

it('cancels a synthetic count-in without storing a take and restores the original click state', async () => {
  const store = song();
  store.live = 'on';
  const arm = vi.spyOn(store, 'armLive').mockResolvedValue(false);
  Object.assign(store.studio, { resume: vi.fn(), metronome: false });
  Object.assign(store.studio.audio, { position: () => 0 });
  Object.assign(store.studio.scheduler, { bpm: 120, playing: true, tickAtFrame: () => 0 });
  const work = store.audioWork;
  expect(await work.recordTake(0, 0, { countIn: 1, bars: 2 })).toMatchObject({ ok: true });
  expect(arm).not.toHaveBeenCalled();
  expect(store.studio.metronome).toBe(true);
  expect(store.studio.liveTap).toBeTypeOf('function');
  const done = work.takeDone;
  expect(work.cancelTake()).toBe(true);
  expect(await done).toEqual({ ok: false, reason: 'the take was thrown away' });
  expect(store.studio.metronome).toBe(false);
  expect(store.studio.liveTap).toBeNull();
  expect(store.take).toBeNull();
  expect(work.cancelTake()).toBe(false);
  expect(await listSamples()).toEqual([]);
});

it('reports cancellation and render failure separately and clears loop bounce progress', async () => {
  const store = song();
  const render = vi.mocked(store.studio.renderBuffers);
  const loop = { on: true, startTick: TICKS_PER_BAR, endTick: TICKS_PER_BAR * 3 };
  store.project = { ...store.project, arrangement: { ...emptyArrangement(), loop } };
  render.mockRejectedValueOnce(new RenderError('cancelled', {
    ok: false, error: 'cancelled', render_id: 'bounce', stage: 'rendering', timeout_ms: 5000, retryable: false,
    progress: {
      rendered_frames: 0, total_frames: 192000, last_completed_block: -1,
      outstanding_blocks: 0, last_response_ms_ago: null, elapsed_ms: 10,
    },
  })).mockRejectedValueOnce(new Error('instrument stopped'));
  const bounce = () => store.audioWork.bounce({ what: 'loop', tail: 0.5 });
  expect(await bounce()).toEqual({ ok: false, reason: 'bounce cancelled' });
  expect(store.exportProgress).toBeNull();
  expect(render.mock.calls[0]![0]).toEqual({ startTick: TICKS_PER_BAR, endTick: TICKS_PER_BAR * 3 });
  expect(await bounce()).toEqual({ ok: false, reason: 'bounce failed: instrument stopped' });
  expect(store.exportProgress).toBeNull();
  expect(await listSamples()).toEqual([]);
});

it('refuses to save a bounce that lost an insert on the chosen track or its sidechain', async () => {
  const store = song();
  store.addDevice('acid', 0);
  store.addDevice('fx-saturate', 0, 'wasm');
  store.addDevice('op1-vocoder', 1);
  expect(store.setSidechain(1, 0)).toBe(true);
  const loop = { on: true, startTick: 0, endTick: TICKS_PER_BAR };
  store.project = { ...store.project, arrangement: { ...emptyArrangement(), loop } };
  const fx = store.project.tracks[0]!.effects[0]!;
  vi.mocked(store.studio.renderBuffers).mockResolvedValue({
    pcm: [new Float32Array(2048).fill(0.25)], frames: 1024, bodyFrames: 1024, sampleRate: 48000, reports: [],
    skipped: [{ track: 0, slot: 1, kind: fx.kind, id: fx.id, why: 'not loaded' }],
  });
  for (const track of [0, 1, undefined]) {
    const result = await store.audioWork.bounce({ what: 'loop', track });
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/fx-saturate.*not loaded/) });
    expect(store.exportProgress).toBeNull();
  }
  expect(await listSamples()).toEqual([]);
  expect(await store.audioWork.bounce({ what: 'loop', track: 2 })).toMatchObject({ ok: true });
  expect(await listSamples()).toHaveLength(1);
});

it('follows nested groups and transitive sidechains up to the first frozen source only', () => {
  const { project } = song();
  const ref = (id: string, sidechain: string) => ({ id, kind: 'op1-vocoder', sidechain, params: {} });
  const tracks = [
    { ...project.tracks[0]!, id: 'main', group: true },
    { ...project.tracks[1]!, id: 'sub', group: true, output: 'main' },
    { ...project.tracks[2]!, id: 'wet', output: 'sub', instrument: ref('a', 'send') },
    { ...project.tracks[3]!, id: 'send', instrument: ref('b', 'printed') },
    { ...project.tracks[4]!, id: 'printed', instrument: ref('c', 'live'), frozen: { sample: 'clip', at: 1, frames: 128 } },
    { ...project.tracks[5]!, id: 'live' },
  ];
  expect(bounceTracks({ ...project, tracks }, new Set([0]))).toEqual(new Set([0, 1, 2, 3, 4]));
});
