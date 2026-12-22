import { expect, it, vi } from 'vitest';
import { TempoTimeline } from '../src/generated/engine.js';
import type { SongAnchor } from '../src/scheduler.ts';
import { compileTempo, frozenBlockReader, songFrame } from '../src/tempo.ts';

const arrangement = { lanes: [], markers: [], loop: { startTick: 0, endTick: 3840, on: false } };
const t0 = 2 ** 39;
const pcm = Float32Array.from({ length: 240_000 }, (_, i) => (i % 2 ? -i : i) / 262_144);

it('plans only for loaded audio, shares spans across tracks and returns independent transferable stereo blocks', () => {
  const spans = vi.spyOn(TempoTimeline.prototype, 'frozen_spans');
  const steps = vi.spyOn(TempoTimeline.prototype, 'steps');
  try {
    const read = frozenBlockReader({ bpm: 120 }, { t0, frames: 4, song: [] }, { frame: t0 - 1, tick: 0 }, 48000);
    expect(read(undefined)).toEqual(new Float32Array(8));
    const silent = frozenBlockReader({ bpm: 120 }, { t0, frames: 4, song: [] }, null, 48000);
    expect(silent(pcm)).toEqual(new Float32Array(8));
    expect(spans).not.toHaveBeenCalled();
    const full = read(pcm);
    expect(full).toEqual(pcm.slice(2, 10));
    structuredClone(full, { transfer: [full.buffer] });
    expect(full.byteLength).toBe(0);
    expect(read(new Float32Array([1, 2, 3, 4, 5]))).toEqual(new Float32Array([3, 4, 0, 0, 0, 0, 0, 0]));
    expect(read(new Float32Array(2))).toEqual(new Float32Array(8));
    expect(read(pcm)).toEqual(pcm.slice(2, 10));
    expect(spans).toHaveBeenCalledOnce();
    expect(steps).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});

it('clips negative and future anchors, lets later seeks win, and leaves gaps silent', () => {
  const project = { bpm: 120 };
  const song = [
    { frame: t0 + 1, tick: -1 }, { frame: t0 + 29, tick: 7 },
    { frame: t0 + 29, tick: 2 }, { frame: t0 + 40, tick: 0 },
  ];
  const expected = new Float32Array(64);
  expected.set(pcm.slice(0, 6), 52);
  expected.set(pcm.slice(100, 106), 58);
  expect(frozenBlockReader(project, { t0, frames: 32, song }, null, 48000)(pcm)).toEqual(expected);
  expect(frozenBlockReader(project, { t0, frames: 32, song: [] }, null, 48000)(pcm)).toEqual(new Float32Array(64));
  const early = { frame: t0, tick: -1 };
  expect(frozenBlockReader(project, { t0, frames: 5, song: [early] }, null, 48000)(pcm)).toEqual(new Float32Array(10));
});

it('keeps already planned spans stable and picks up tempo edits and output rate changes on the next block', () => {
  const point = { tick: 0, bpm: 120 };
  const project = { bpm: 120, arrangement: { ...arrangement, tempo: [point] } };
  const plan = { t0, frames: 2, song: [{ frame: t0, tick: 1 }] };
  const first = frozenBlockReader(project, plan, null, 48000);
  expect(first(pcm)).toEqual(pcm.slice(50, 54));
  point.bpm = 60;
  expect(frozenBlockReader(project, plan, null, 48000)(pcm)).toEqual(pcm.slice(100, 104));
  expect(frozenBlockReader(project, plan, null, 96000)(pcm)).toEqual(pcm.slice(200, 204));
  expect(first(pcm)).toEqual(pcm.slice(50, 54));
  const map = new TempoTimeline([], 120);
  try {
    expect([...map.frozen_spans(120, 48000, t0, 2, [t0, 1])]).toEqual([50, 0, 4]);
    expect([...map.frozen_spans(60, 48000, t0, 2, [t0, 1])]).toEqual([100, 0, 4]);
  } finally {
    map.free();
  }
});

it('matches per-frame playback through randomized seeks, carries, tempo boundaries and truncated ramps', () => {
  let seed = 0x4fc532;
  function draw(limit: number) {
    seed = (Math.imul(seed, 22695477) + 1) >>> 0;
    return seed % limit;
  }
  const tempo = [
    { tick: 0, bpm: 113 }, { tick: 20, bpm: 113 }, { tick: 79, bpm: 160, ramp: 960 },
    { tick: 600, bpm: 110 }, { tick: 600, bpm: 140 }, { tick: 1240, bpm: 65, ramp: 2500 },
  ];
  const project = { bpm: 113, arrangement: { ...arrangement, tempo } };
  const steps = compileTempo(tempo, project.bpm);
  for (let i = 0; i < 160; i++) {
    const rate = [44100, 48000, 96000][draw(3)]!;
    const frames = 1 + draw(512);
    const carry = draw(5) ? { frame: t0 - draw(10000), tick: draw(4000) } : null;
    const song = Array.from({ length: draw(8) }, () => ({ frame: t0 + draw(frames), tick: draw(4100) - 100 }));
    song.sort((a, b) => a.frame - b.frame);
    const read = frozenBlockReader(project, { t0, frames, song }, carry, rate);
    const expected = new Float32Array(frames * 2);
    let active: SongAnchor | null = carry;
    let next = 0;
    for (let j = 0; j < frames; j++) {
      while (next < song.length && song[next]!.frame <= t0 + j) active = song[next++]!;
      if (!active) continue;
      const src = songFrame(steps, project.bpm, active.tick, rate, 0) + (t0 + j - active.frame);
      if (src < 0 || src * 2 >= pcm.length) continue;
      expected[j * 2] = pcm[src * 2]!;
      expected[j * 2 + 1] = pcm[src * 2 + 1]!;
    }
    expect(read(pcm)).toEqual(expected);
  }
});
