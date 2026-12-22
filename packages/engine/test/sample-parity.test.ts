import { describe, expect, it } from 'vitest';
import {
  MAX_SAMPLE_FRAMES, MAX_SLICES, checkAudio, normalizeAudio, normalizeSlices, resample, sampleId, stretch,
  ticksPerFrame, toMono, transientSlices, warpRatio, zoneFor,
} from '../src/audio.ts';
import { MAX_ZONES, autoKeymap, checkKeymap, keymapSamples, keymapZone, normalizeKeymap, zonesAt } from '../src/keymap.ts';

const sample = `sha256:${'a'.repeat(64)}`;
const alternate = `sha256:${'b'.repeat(64)}`;
const source = { sample, start: 480, frames: 9600, gain: -3, bpm: 174 };
const stretched = { sample: alternate, bpm: 87 };
const key = { sample, frames: 25, root: 60, lo: 0, hi: 127 };

describe('sample addresses and boundaries', () => {
  // Captured at 7023da4. A nonzero byte offset catches whole-buffer hashing
  // and a partial final frame distinguishes identity and processing paths.
  const pcm = Float32Array.from({ length: 16525 }, (_, i) => ((((i - 2) * 73 + 19) % 1009) - 504) / 512).subarray(2, 16523);

  it('preserves complete source bytes, including independent identity stretches', async () => {
    const copy = stretch(pcm, 1.0000001);
    expect(copy).not.toBe(pcm);
    expect(copy.buffer).not.toBe(pcm.buffer);
    expect(resample(pcm, 48000, 48000)).toBe(pcm);
    const id = 'sha256:181ac9c7aa53dc6b82e0e68af18b9532880f767da4f367fe8c6d64d8470f70ee';
    expect(await sampleId(pcm)).toBe(id);
    expect(await sampleId(copy)).toBe(id);
  });

  it('matches stored sample IDs after resampling, downmixing and WSOLA', async () => {
    const results = [
      toMono(pcm), resample(pcm, 44100, 48000), resample(pcm, 96000, 44100),
      stretch(pcm, 0.752, 44100), stretch(pcm, 1.861), stretch(pcm, 0.01, 1000), stretch(pcm, 9, 22050),
    ];
    expect(await Promise.all(results.map(sampleId))).toEqual([
      'sha256:3039fd4286ea20437d9920b7d8545320cd63596a0b0149a88dacf99b6ef2266e',
      'sha256:939f89f1a3f03fb0fba513515af71dec000486d7d6e237d9e99dc0edbfca04f6',
      'sha256:a299cf6283f46d82e7ddf6d6eff0f8eddc298a0b3a02981a5be400944a8527ae',
      'sha256:eece4fbb952da7e79a7b7a905f15cd0bd36c81a8a6eb0b0ad61718ba5d35022d',
      'sha256:813d4c7a210c28c06f7e62ff0300a12d271977356ef728bbed1e7f1a5ebf8b41',
      'sha256:8d2e92ee66b756a37b7f98483c30a7f33ae4380f2d2dd66dc89a07b6f500454f',
      'sha256:690e4447898f2d3896cd5b8bb7929c9427eb529e4e69017fdecafa2bedb4d05e',
    ]);
  });

  it('preserves partial input semantics and rejects impossible allocations without trapping', () => {
    expect(resample(Float32Array.of(1), 44100, 48000)).toEqual(Float32Array.of(NaN, NaN));
    expect(resample(new Float32Array(), 0, 48000)).toHaveLength(0);
    expect(() => resample(pcm, 0, 48000)).toThrow(RangeError);
    expect(resample(Float32Array.of(0, 1, 1, 0), 24000, 48000)).toEqual(Float32Array.of(0, 1, 0.5, 0.5, 1, 0, 1, 0));
    const hits = new Float32Array(768).fill(1, 256, 512).fill(2, 512);
    expect(transientSlices(hits, 2, 0)).toEqual([0, 256]);
    expect(transientSlices(new Float32Array(511))).toEqual([0]);
  });
});

describe('clip metadata at the Wasm boundary', () => {
  it('retains the first reason for malformed data and does not coerce numeric strings', () => {
    expect(checkAudio(null)).toBe('bad audio');
    expect(checkAudio(false)).toBe('bad audio');
    expect(checkAudio({ ...source, frames: MAX_SAMPLE_FRAMES + 1, bpm: 0 })).toBe('bad audio region');
    expect(checkAudio({ ...source, bpm: '120' })).toBe('bad audio bpm');
    expect(checkAudio({ ...source, gain: null })).toBe('bad audio gain');
    expect(checkAudio({ ...source, slices: Array(MAX_SLICES + 1).fill(0) })).toBe('bad audio slices');
    for (const bad of [null, {}, { sample: 'x' }, { sample, bpm: Infinity }]) {
      expect(checkAudio({ ...source, stretched: bad })).toBe('bad audio stretch');
    }
    expect(checkAudio({ ...source, gain: undefined, slices: [0, 2], stretched })).toBeNull();
  });

  it('retains property order, scaling and the original source for stale stretches', () => {
    const clip = normalizeAudio({ ...source, reverse: true, warp: true, stretched, slices: [4800.4, 0, 4800, -1, 9600] });
    expect(JSON.stringify(clip)).toBe(JSON.stringify({ ...source, reverse: true, slices: [0, 4800], warp: true, stretched }));
    expect(normalizeSlices([3, 0, 2, 3.5, 4], 4)).toEqual([0, 2, 3]);
    expect(warpRatio(source, 87)).toBe(1);
    expect(warpRatio(clip, 87)).toBe(2);
    expect(ticksPerFrame(120, 48000)).toBe(0.04);
    expect(zoneFor(clip, 37, 87.0000001, 44100)).toMatchObject({ sample: alternate, start: 9702, frames: 8820, reverse: true });
    expect(zoneFor(clip, 36, 87.01)).toMatchObject({ sample, start: 480, frames: 4800 });
  });
});

describe('keymap boundary and round-robin identity', () => {
  it('validates in file order and preserves optional zeroes when normalizing', () => {
    expect(checkKeymap(null)).toBe('bad keymap');
    expect(checkKeymap(0)).toBe('bad keymap');
    expect(checkKeymap({ zones: Array(MAX_ZONES + 1).fill(key) })).toBe('bad keymap zones');
    expect(checkKeymap({ zones: [null], rr: 'shuffle' })).toBe('bad keymap rr');
    expect(checkKeymap({ zones: [null], rr: 'cycle' })).toBe('bad keymap zone');
    expect(checkKeymap({ zones: [false] })).toBe('bad keymap zone');
    expect(checkKeymap({ zones: [{}] })).toBe('bad keymap sample');
    for (const field of ['start', 'gain', 'tune', 'vlo', 'vhi']) {
      expect(checkKeymap({ zones: [key, { ...key, [field]: '0' }, null] })).toBe(`bad keymap zone ${field}`);
    }
    const map = normalizeKeymap({ rr: 'random', zones: [{ ...key, start: 0.1, tune: -0.5, reverse: true, vlo: 0.0001, vhi: 0.9999 }] });
    expect(checkKeymap(map)).toBeNull();
    expect(map).toStrictEqual({ zones: [{ ...key, start: 0, tune: -0, vlo: 0, vhi: 1, reverse: true }], rr: 'random' });
    expect(keymapZone(map, 60, 1, new Map())?.reverse).toBe(true);
  });

  it('uses the original host Map and exact seeded picks, including large turn numbers', () => {
    const zones = ['a', 'b', 'c', 'd'].map((sample) => ({ ...key, sample }));
    const map = { zones, rr: 'random' as const };
    const rr = new Map<string, number>();
    expect(keymapZone(map, 128, 1, rr)).toBeNull();
    expect(rr.size).toBe(0);
    const series = (pitch: number) => Array.from({ length: 8 }, () => keymapZone(map, pitch, 1, rr)?.sample).join('');
    expect(series(60)).toBe('bdccdcdc');
    expect([...rr.entries()]).toEqual([['0,1,2,3', 8]]);
    rr.set('0,1,2,3', 9123456789);
    expect(series(72)).toBe('dcbbdacd');
    expect(keymapSamples(undefined)).toEqual([]);
    expect(keymapSamples({ zones: [...zones, ...zones] })).toEqual(['a', 'b', 'c', 'd']);
  });

  it('orders tied levels by host locale and puts unpitched samples in import order', () => {
    const samples = [
      { sample: alternate, frames: 25, root: 60, level: -20 },
      { sample, frames: 25, root: 60, level: -20, tune: 12.5 },
      { sample: 'kick', frames: 25, root: null, level: null, tune: 7 },
      { sample: 'clap', frames: 25, root: null, level: null },
    ];
    const result = autoKeymap(samples, { layerDb: 2, layers: false, spread: 5, base: 126 });
    expect(result.zones.map((z) => [z.sample, z.lo, z.hi, z.tune])).toEqual([
      [sample, 55, 65, 13], [alternate, 55, 65, undefined],
      ['kick', 126, 126, undefined], ['clap', 127, 127, undefined],
    ]);
    expect(zonesAt(result, 60, 0)).toEqual([0, 1]);
    const silent = samples.slice(0, 2).map((s) => ({ ...s, level: -Infinity }));
    expect(zonesAt(autoKeymap(silent, { layers: false }), 60, 0.5)).toEqual([0, 1]);
  });
});
