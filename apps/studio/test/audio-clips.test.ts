import { describe, expect, it, beforeEach } from 'vitest';
import { emptyClip, emptyProject, SLICE_NOTE, ROOT_NOTE, TICKS_PER_BAR, type Clip, type Project } from '@wubl/engine';
import { stretchReady, bounceTarget, clipName, describeAudio, needsStretch, newAudioClip, patchAudio, placeAudioClip, samplerPlacement, samplesUsed, sliceClip, slicePoints, stretchRatio, withStretched } from '../src/audio-clips.ts';
import { describeChange } from '../src/history.ts';
import { getSample, listSamples, putSample, resetSampleMemory, sampleUsage, deleteSampleBytes, MAX_SAMPLE_FRAMES } from '../src/samples.ts';

const ID = 'sha256:' + 'a'.repeat(64);
const ID2 = 'sha256:' + 'b'.repeat(64);
/** Two bars at 120 BPM, 48 kHz. */
const FRAMES = 4 * 48000;

const withTrack = (p: Project, i: number, f: (t: Project['tracks'][number]) => Project['tracks'][number]): Project => ({ ...p, tracks: p.tracks.map((t, j) => (j === i ? f(t) : t)) });
const audio = (o: Partial<NonNullable<Clip['audio']>> = {}) => newAudioClip('LOOP', { sample: ID, start: 0, frames: FRAMES, gain: 0, bpm: 120, ...o }, 120);

describe('sampler placement', () => {
  const p = emptyProject('t');
  it('adds a sampler to a track without an instrument', () => {
    expect(samplerPlacement(p, 2)).toEqual({ ok: true, track: 2, instrument: 'add' });
  });
  it('keeps a sampler', () => {
    const q = withTrack(p, 0, (t) => ({ ...t, instrument: { id: 's', kind: 'sampler', params: {} } }));
    expect(samplerPlacement(q, 0)).toEqual({ ok: true, track: 0, instrument: 'keep' });
  });
  it('replaces another instrument only when no clip plays notes on it', () => {
    const q = withTrack(p, 0, (t) => ({ ...t, instrument: { id: 'd', kind: 'poly', params: {} }, slots: t.slots.map((c, r) => (r === 0 ? emptyClip('A1') : c)) }));
    expect(samplerPlacement(q, 0)).toEqual({ ok: true, track: 0, instrument: 'replace' });
    const notes = withTrack(q, 0, (t) => ({ ...t, slots: t.slots.map((c, r) => (r === 0 && c ? { ...c, notes: [{ tick: 0, dur: 240, pitch: 60, vel: 1 }] } : c)) }));
    expect(samplerPlacement(notes, 0)).toEqual({ ok: true, track: 1, instrument: 'add' });
    // Track 1 not empty (has a clip): the next one.
    const busy = withTrack(notes, 1, (t) => ({ ...t, slots: t.slots.map((c, r) => (r === 3 ? emptyClip('D2') : c)) }));
    expect(samplerPlacement(busy, 0)).toEqual({ ok: true, track: 2, instrument: 'add' });
  });
  it('refuses when every other track is taken', () => {
    let q = withTrack(p, 0, (t) => ({ ...t, name: 'KEYS', instrument: { id: 'd', kind: 'poly', params: {} }, slots: t.slots.map((c, r) => (r === 0 ? { ...emptyClip('A1'), notes: [{ tick: 0, dur: 240, pitch: 60, vel: 1 }] } : c)) }));
    for (let i = 1; i < q.tracks.length; i++) q = withTrack(q, i, (t) => ({ ...t, instrument: { id: `x${i}`, kind: 'drums', params: {} } }));
    const r = samplerPlacement(q, 0);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/KEYS plays notes/);
    expect(typeof placeAudioClip(q, 0, 0, audio())).toBe('string');
  });
  it('places the clip and the sampler in one project', () => {
    const r = placeAudioClip(p, 3, 2, audio());
    if (typeof r === 'string') throw new Error(r);
    expect(r.project.tracks[3]!.instrument?.kind).toBe('sampler');
    expect(r.project.tracks[3]!.name).toBe('SAMPLE');
    expect(r.project.tracks[3]!.slots[2]?.audio?.sample).toBe(ID);
    expect(r.sampler).toBe('add');
  });
});

describe('audio clips', () => {
  it('start as whole bars with one root note', () => {
    const c = audio();
    expect(c.lengthTicks).toBe(2 * TICKS_PER_BAR);
    expect(c.notes).toEqual([{ tick: 0, dur: 2 * TICKS_PER_BAR, pitch: ROOT_NOTE, vel: 1 }]);
  });
  it('names clips from files', () => {
    expect(clipName('amen break.wav')).toBe('AMEN BREAK');
    expect(clipName('...')).toBe('AUDIO');
  });
  it('trims and re-fits length and default notes', () => {
    const c = patchAudio(audio(), { frames: FRAMES / 2 }, 120, FRAMES);
    expect(c.audio!.frames).toBe(FRAMES / 2);
    expect(c.lengthTicks).toBe(TICKS_PER_BAR);
    expect(c.notes[0]!.dur).toBe(TICKS_PER_BAR);
    // Bounded by the source.
    expect(patchAudio(audio(), { start: FRAMES - 10, frames: 1000 }, 120, FRAMES).audio!.frames).toBe(10);
  });
  it('gain alone changes no timing', () => {
    const c0 = audio();
    const c = patchAudio(c0, { gain: -6 }, 120);
    expect(c.audio!.gain).toBe(-6);
    expect(c.notes).toBe(c0.notes);
  });
  it('can turn reverse and warp off independently without discarding the sample', () => {
    const both = audio({ reverse: true, warp: true });
    const forward = patchAudio(both, { reverse: false }, 120);
    expect(forward.audio?.reverse).toBeUndefined();
    expect(forward.audio?.warp).toBe(true);
    const dry = patchAudio(forward, { warp: false }, 120);
    expect(dry.audio?.warp).toBeUndefined();
    expect(dry.audio?.sample).toBe(ID);
  });
  it('a source tempo change drops the stretched copy', () => {
    const c = withStretched(patchAudio(audio({ bpm: 100 }), { warp: true }, 120), ID2, 120);
    expect(c.audio!.stretched).toEqual({ sample: ID2, bpm: 120 });
    expect(patchAudio(c, { bpm: 90 }, 120).audio!.stretched).toBeUndefined();
    expect(patchAudio(c, { gain: 3 }, 120).audio!.stretched).toBeDefined();
  });
});

describe('slicing', () => {
  it('grid slices per bar and exact counts', () => {
    const c = audio();
    expect(slicePoints(c, '1/4')).toHaveLength(8);
    expect(slicePoints(c, 3)).toEqual([0, 64000, 128000]);
    expect(slicePoints(c, '1/16')).toHaveLength(32);
    expect(typeof slicePoints(c, 100)).toBe('string');
    expect(slicePoints(c, 'off')).toEqual([]);
    expect(typeof slicePoints(c, 'transients')).toBe('string');
  });
  it('writes one note per slice from note 36, and unslices to the root note', () => {
    const c = audio();
    const s = sliceClip(c, slicePoints(c, '1/4') as number[], 120);
    expect(s.audio!.slices).toHaveLength(8);
    expect(s.notes.map((n) => n.pitch)).toEqual([...Array(8).keys()].map((i) => SLICE_NOTE + i));
    expect(s.notes[1]!.tick).toBe(960);
    const off = sliceClip(s, [], 120);
    expect(off.audio!.slices).toBeUndefined();
    expect(off.notes).toEqual([{ tick: 0, dur: 2 * TICKS_PER_BAR, pitch: ROOT_NOTE, vel: 1 }]);
  });
  it('transients come from the signal', () => {
    const mono = new Float32Array(FRAMES);
    for (const at of [0, 24000, 48000, 72000]) for (let i = 0; i < 2000; i++) mono[at + i] = Math.exp(-i / 400) * 0.9;
    const pts = slicePoints(audio(), 'transients', mono) as number[];
    expect(pts[0]).toBe(0);
    expect(pts.length).toBeGreaterThanOrEqual(4);
  });
});

describe('stretch', () => {
  it('a warped clip takes bars at its own tempo once stretched, and regenerates slice notes', () => {
    const c = sliceClip(patchAudio(audio({ bpm: 100 }), { warp: true }, 120), [0, 96000], 120);
    const s = withStretched(c, ID2, 120);
    // 4 s at 100 BPM = 1.67 bars → 2 bars.
    expect(s.lengthTicks).toBe(2 * TICKS_PER_BAR);
    expect(s.notes.map((n) => n.pitch)).toEqual([SLICE_NOTE, SLICE_NOTE + 1]);
  });
  it('finds warped clips that need a render, and refuses ratios past 4×', () => {
    let p = emptyProject('t');
    p = withTrack(p, 0, (t) => ({ ...t, slots: t.slots.map((c, r) => (r === 0 ? patchAudio(audio({ bpm: 100 }), { warp: true }, 120) : r === 1 ? audio() : c)) }));
    expect(needsStretch(p).map((x) => x.slot)).toEqual([0]);
    const done = withTrack(p, 0, (t) => ({ ...t, slots: t.slots.map((c, r) => (r === 0 && c ? withStretched(c, ID2, p.bpm) : c)) }));
    expect(needsStretch(done)).toEqual([]);
    expect(needsStretch({ ...done, bpm: 140 })).toHaveLength(1);
    expect(stretchRatio(audio({ bpm: 100 }).audio!, 125)).toBe(0.8);
    expect(typeof stretchRatio(audio({ bpm: 40 }).audio!, 200)).toBe('string');
    expect([...samplesUsed(done)].sort()).toEqual([ID, ID2]);
    // A stretched copy whose bytes are gone (deleted after a tempo change, then undone back to) renders again.
    expect(needsStretch(done, (id) => id !== ID2)).toHaveLength(1);
    expect(stretchReady(audio({ bpm: 120 }).audio!, 120, () => false)).toBe(true);
  });
});

describe('bounce target', () => {
  const p = emptyProject('t');
  it('defaults to the first empty track in the row', () => {
    const q = withTrack(p, 0, (t) => ({ ...t, instrument: { id: 'd', kind: 'drums', params: {} } }));
    expect(bounceTarget(q, 2)).toEqual({ track: 1, slot: 2 });
  });
  it('takes an empty slot, refuses a full one', () => {
    const q = withTrack(p, 4, (t) => ({ ...t, slots: t.slots.map((c, r) => (r === 1 ? emptyClip('B5') : c)) }));
    expect(bounceTarget(q, 0, { track: 4, slot: 2 })).toEqual({ track: 4, slot: 2 });
    expect(typeof bounceTarget(q, 0, { track: 4, slot: 1 })).toBe('string');
    expect(typeof bounceTarget(q, 0, { track: 9, slot: 1 })).toBe('string');
  });
});

describe('history labels for audio', () => {
  it('says what changed', () => {
    const c = audio();
    expect(describeAudio(c.audio!, patchAudio(c, { gain: -3 }, 120).audio!, 'LOOP')).toBe('gain LOOP -3.0 dB');
    expect(describeAudio(c.audio!, patchAudio(c, { warp: true }, 120).audio!, 'LOOP')).toBe('warp on · LOOP');
    expect(describeAudio(c.audio!, sliceClip(c, [0, 1000], 120).audio!, 'LOOP')).toBe('slice LOOP · 2 slices');
    const p = withTrack(emptyProject('t'), 0, (t) => ({ ...t, name: 'BREAK' }));
    const a = withTrack(p, 0, (t) => ({ ...t, slots: t.slots.map((x, r) => (r === 0 ? c : x)) }));
    const b = withTrack(a, 0, (t) => ({ ...t, slots: t.slots.map((x, r) => (r === 0 && x ? patchAudio(x, { frames: FRAMES / 2 }, 120) : x)) }));
    expect(describeChange(a, b)).toBe('trim LOOP');
    expect(describeChange(p, a)).toBe('new audio clip LOOP on BREAK');
  });
});

describe('sample store (memory, no IndexedDB)', () => {
  beforeEach(() => resetSampleMemory());
  it('stores by content, lists, counts usage and deletes', async () => {
    const pcm = new Float32Array(2000).map((_, i) => Math.sin(i / 10));
    const a = await putSample(pcm, 'tone');
    if (!a.ok) throw new Error(a.reason);
    expect(a.id).toMatch(/^sha256:[0-9a-f]{64}$/);
    const again = await putSample(pcm.slice(), 'tone again');
    expect(again.ok && again.id).toBe(a.id);
    expect(again.ok && again.existed).toBe(true);
    expect((await listSamples()).map((x) => x.name)).toEqual(['tone']);
    expect((await sampleUsage()).used).toBe(8000);
    expect(await getSample(a.id)).toStrictEqual(pcm);
    await deleteSampleBytes(a.id);
    expect(await listSamples()).toEqual([]);
    expect(await getSample(a.id)).toBeNull();
  });
  it('refuses more than ten minutes', async () => {
    const r = await putSample(new Float32Array((MAX_SAMPLE_FRAMES + 1) * 2), 'long');
    expect(r.ok).toBe(false);
  });
});
