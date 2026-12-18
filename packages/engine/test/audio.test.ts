import { describe, expect, it } from 'vitest';
import type { DeviceEvent } from '@wubl/protocol';
import { emptyProject, checkProject, normalizeProject, type Clip, type Project } from '../src/project.ts';
import { Scheduler } from '../src/scheduler.ts';
import { TICKS_PER_BAR } from '../src/time.ts';
import {
  SAMPLE_RATE, audioBars, audioNotes, checkAudio, gridSlices, guessBpm, normalizeAudio, resample, stretch, transientSlices, zoneFor, type AudioClip,
} from '../src/audio.ts';

const A = `sha256:${'a'.repeat(64)}`;
const S = `sha256:${'b'.repeat(64)}`;
const base: AudioClip = { sample: A, start: 0, frames: SAMPLE_RATE * 2, gain: 0, bpm: 120 };

describe('audio clips', () => {
  it('validates and normalises clip.audio', () => {
    expect(checkAudio(base)).toBeNull();
    expect(checkAudio({ ...base, sample: 'nope' })).toBe('bad audio sample');
    expect(checkAudio({ ...base, frames: 0 })).toBe('bad audio region');
    expect(checkAudio({ ...base, slices: ['x'] })).toBe('bad audio slices');
    const n = normalizeAudio({ ...base, start: 1.4, slices: [500, 100, 100, 9e9], gain: 99 });
    expect(n.start).toBe(1);
    expect(n.slices).toEqual([0, 100, 500]);
    expect(n.gain).toBe(24);
  });

  it('round-trips through checkProject and normalizeProject', () => {
    const p = emptyProject();
    const clip: Clip = { id: 'c', name: 'BRK', lengthTicks: TICKS_PER_BAR, notes: audioNotes(base, TICKS_PER_BAR, 120), audio: base };
    const q = { ...p, tracks: p.tracks.map((t, i) => (i ? t : { ...t, slots: t.slots.map((c, j) => (j ? c : clip)) })) };
    const back = checkProject(JSON.parse(JSON.stringify(q)));
    expect(typeof back).not.toBe('string');
    expect(normalizeProject(back as Project).tracks[0]!.slots[0]!.audio).toEqual(base);
    const bad = JSON.parse(JSON.stringify(q));
    bad.tracks[0].slots[0].audio.sample = 'x';
    expect(checkProject(bad)).toBe('bad audio sample');
  });

  it('zones: unsliced notes transpose the whole region; sliced notes pick slices from 36', () => {
    expect(zoneFor(base, 60, 120)).toEqual({ sample: A, start: 0, frames: 96000, semis: 0, gain: 1 });
    expect(zoneFor(base, 67, 120)!.semis).toBe(7);
    const sl = { ...base, start: 1000, slices: [0, 24000, 48000, 72000] };
    expect(zoneFor(sl, 37, 120)).toMatchObject({ start: 25000, frames: 24000, semis: 0 });
    expect(zoneFor(sl, 39, 120)).toMatchObject({ start: 73000, frames: 24000 });
    expect(zoneFor(sl, 40, 120)).toBeNull();
    expect(zoneFor(sl, 35, 120)).toBeNull();
    expect(zoneFor({ ...base, gain: -6.0206 }, 60, 120)!.gain).toBeCloseTo(0.5, 4);
  });

  it('zones scale to the studio rate', () => {
    expect(zoneFor({ ...base, start: 4800 }, 60, 120, 44100)).toMatchObject({ start: 4410, frames: 88200 });
  });

  it('a warped clip plays its stretched copy only when it was rendered for the song tempo', () => {
    const w: AudioClip = { ...base, bpm: 174, warp: true, slices: [0, 48000], stretched: { sample: S, bpm: 87 } };
    expect(zoneFor(w, 37, 87)).toMatchObject({ sample: S, start: 96000, frames: 96000 });
    expect(zoneFor(w, 37, 120)).toMatchObject({ sample: A, start: 48000, frames: 48000 });
    expect(zoneFor({ ...w, warp: false }, 37, 87)!.sample).toBe(A);
  });

  it('notes: one root note unsliced; sliced notes land where the slices fall', () => {
    expect(audioNotes(base, TICKS_PER_BAR, 120)).toEqual([{ tick: 0, dur: TICKS_PER_BAR, pitch: 60, vel: 1 }]);
    // 2 s at 120 bpm = 1 bar; four equal slices = four beats.
    const sl = { ...base, slices: gridSlices(base.frames, 4) };
    expect(audioNotes(sl, TICKS_PER_BAR, 120).map((n) => [n.tick, n.pitch])).toEqual([[0, 36], [960, 37], [1920, 38], [2880, 39]]);
    expect(audioBars(base.frames, 120)).toBe(1);
  });

  it('guesses a tempo that makes the region whole bars', () => {
    expect(guessBpm(SAMPLE_RATE * 2)).toBe(120);
    // 7.4 s amen-ish loop: 4 bars at about 129.7 bpm.
    expect(guessBpm(Math.round(SAMPLE_RATE * 7.4))).toBeCloseTo(129.73, 1);
  });

  it('finds transients at hits', () => {
    const n = SAMPLE_RATE;
    const m = new Float32Array(n);
    for (const at of [0, 12000, 24000, 36000]) for (let i = 0; i < 3000; i++) m[at + i] = Math.sin(i * 0.3) * Math.exp(-i / 600);
    const s = transientSlices(m, 16);
    expect(s[0]).toBe(0);
    expect(s.length).toBe(4);
    s.slice(1).forEach((x, i) => expect(Math.abs(x - (i + 1) * 12000)).toBeLessThan(512));
  });

  it('stretches to the right length, deterministically, and keeps the pitch', () => {
    const n = SAMPLE_RATE;
    const pcm = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) pcm[i * 2] = pcm[i * 2 + 1] = Math.sin((2 * Math.PI * 440 * i) / SAMPLE_RATE) * 0.5;
    const out = stretch(pcm, 1.5);
    expect(out.length).toBe(Math.round(n * 1.5) * 2);
    expect(stretch(pcm, 1.5)).toEqual(out);
    // Zero crossings per second in the middle stay ~880 (440 Hz).
    let z = 0;
    const a = Math.round(n * 0.25), b = Math.round(n * 1.25);
    for (let i = a + 1; i < b; i++) if ((out[(i - 1) * 2]! < 0) !== (out[i * 2]! < 0)) z++;
    expect(z / ((b - a) / SAMPLE_RATE)).toBeGreaterThan(860);
    expect(z / ((b - a) / SAMPLE_RATE)).toBeLessThan(900);
    for (const v of out) expect(Math.abs(v)).toBeLessThan(1);
  });

  it('resamples linearly', () => {
    const pcm = Float32Array.from({ length: 200 }, (_, i) => i >> 1);
    const out = resample(pcm, 48000, 24000);
    expect(out.length).toBe(100);
    expect(out[2]).toBe(2);
  });
});

describe('scheduler and audio clips', () => {
  it('auditions a selected slice before transport starts and ignores unmapped slices', () => {
    const p = emptyProject();
    const audio = { ...base, start: 512, reverse: true, slices: gridSlices(base.frames, 4) };
    const clip = { id: 'test', name: 'BREAK', lengthTicks: TICKS_PER_BAR, notes: [], audio };
    const s = new Scheduler({ ...p, tracks: p.tracks.map((t, i) => i ? t : {
      ...t, instrument: { id: 'smp', kind: 'sampler', params: {} }, slots: t.slots.map((c, j) => j === 5 ? clip : c),
    }) }, SAMPLE_RATE, 512);
    s.live(0, { kind: 'on', note: 38, vel: 0.75 }, 5);
    s.live(0, { kind: 'on', note: 40, vel: 1 }, 5);
    expect(s.next().notes[0]).toMatchObject([
      { kind: 'zone', note: 38, sample: A, start: 48512, frames: 24000, reverse: true },
      { kind: 'on', note: 38, vel: 0.75 },
    ]);
    expect(s.playing).toBe(false);
  });

  it('sends the zone right before each note-on of an audio clip', () => {
    const p = emptyProject();
    const a: AudioClip = { ...base, slices: gridSlices(base.frames, 4) };
    const clip: Clip = { id: 'c', name: 'BRK', lengthTicks: TICKS_PER_BAR, notes: audioNotes(a, TICKS_PER_BAR, p.bpm), audio: a };
    const proj: Project = { ...p, bpm: 120, tracks: p.tracks.map((t, i) => (i ? t : { ...t, instrument: { id: 'smp', kind: 'sampler', params: {} }, slots: t.slots.map((c, j) => (j ? c : clip)) })) };
    const s = new Scheduler(proj, 48000, 512);
    s.launch(0, 0);
    const evs: DeviceEvent[] = [];
    for (let b = 0; b < 200; b++) evs.push(...s.next().notes[0]!);
    const ons = evs.filter((e) => e.kind === 'on');
    expect(ons.length).toBeGreaterThanOrEqual(4);
    for (const on of ons) {
      const i = evs.indexOf(on);
      const z = evs[i - 1]!;
      expect(z.kind).toBe('zone');
      if (z.kind === 'zone' && on.kind === 'on') {
        expect(z.t).toBe(on.t);
        expect(z.note).toBe(on.note);
        expect(z.start).toBe((on.note - 36) * 24000);
      }
    }
  });
});
