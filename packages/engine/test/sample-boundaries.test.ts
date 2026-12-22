import { describe, expect, it } from 'vitest';
import { audioNotes, checkAudio, guessBpm, transientSlices, zoneFor } from '../src/audio.ts';
import { Planner } from '../src/generated/planner.js';
import * as wasm from '../src/generated/sample.js';
import { MAX_ZONES, autoKeymap, checkKeymap, zonesAt } from '../src/keymap.ts';
import { PlanReader } from '../src/planner-block.ts';
import { checkProject, emptyClip, emptyProject, newTrack, normalizeProject } from '../src/project.ts';

const address = (digit: string) => `sha256:${digit.repeat(64)}`;
const sample = address('a');
const region = { sample, start: 0, frames: 48000, bpm: 120 };
const sliced = { ...region, gain: 0, slices: [0, 12000, 24000, 36000] };

describe('sample editor boundaries', () => {
  it('rejects invalid offsets and supplies the omitted gain in an older project', () => {
    expect(checkAudio({ ...region, start: -1 })).toBe('bad audio region');
    expect(checkAudio({ ...region, start: '0' })).toBe('bad audio region');
    const song = emptyProject();
    const track = song.tracks[0]!;
    const clip = { ...emptyClip(), audio: region };
    const first = { ...track, slots: [clip, ...track.slots.slice(1)] };
    const checked = checkProject({ ...song, tracks: [first, ...song.tracks.slice(1)] });
    if (typeof checked === 'string') throw new Error(checked);
    expect(normalizeProject(checked).tracks[0]!.slots[0]!.audio).toEqual({ ...region, gain: 0 });
  });

  it('chooses the lower tempo when one bar at 80 and two at 160 fit equally well', () => {
    expect(guessBpm(3 * 48000)).toBe(80);
  });

  it('stops on the shortened clip boundary and keeps the source grid when warping', () => {
    const expected = [
      { tick: 0, dur: 480, pitch: 36, vel: 1 },
      { tick: 480, dur: 480, pitch: 37, vel: 1 },
    ];
    expect(audioNotes(sliced, 960, 120)).toEqual(expected);
    expect(audioNotes({ ...sliced, warp: true }, 960, 90)).toEqual(expected);
  });

  it('preserves the original result for a fractional slice index', () => {
    expect(zoneFor(sliced, 36.5, 120)).toMatchObject({ start: NaN, frames: NaN });
    expect(zoneFor(sliced, 37, 120)).toMatchObject({ start: 12000, frames: 12000 });
  });

  it('requires a relative transient above the recent level as well as an absolute rise', () => {
    const mono = new Float32Array(768).fill(0.5).fill(0.75, 256).fill(1, 512);
    expect(transientSlices(mono, 8, 0)).toEqual([0, 512]);
  });

  it('rejects a key region trimmed to zero frames', () => {
    expect(checkKeymap({ zones: [{ sample, root: 60, lo: 60, hi: 60, frames: 0 }] })).toBe('bad keymap zone range');
  });

  it('keeps samples without a loudness reading together with measured samples on the same key', () => {
    const voice = { root: 60, frames: 24000, level: null };
    const quiet = address('c'), loud = address('d');
    const map = autoKeymap([
      { ...voice, sample: loud, level: -3 }, { ...voice, sample: address('b') },
      { ...voice, sample: quiet, level: -32 }, { ...voice, sample },
    ]);
    expect(map.zones.map(z => z.sample)).toEqual([sample, address('b'), quiet, loud]);
    expect(zonesAt(map, 60, 0)).toEqual([0, 1, 2, 3]);
    expect(zonesAt(map, 60, 1)).toEqual([0, 1, 2, 3]);
  });
});

describe('sample Wasm entry points', () => {
  it('plays a compact keymap at full velocity with unity gain when optional fields are absent', () => {
    const planner = new Planner(48000, 512);
    try {
      const track = newTrack(0);
      const project = { ...emptyProject(), tracks: [track] };
      const reader = new PlanReader(['', track.id, 'sampler', sample], 1);
      const keymap = { zones: [{ sample: 3, frames: 9600, root: 60, lo: 55, hi: 65 }] };
      planner.project({
        count: 1, bpm: 120, swing: 0, quantum: 0,
        tracks: [{ index: 0, id: 1, instrument: 2, effects: [], torus: false, slots: track.slots.length, keymap }],
      });
      planner.press(0, 62, 1);
      const block = reader.read(planner.next(false, false, () => undefined), project);
      expect(block.notes[0]).toEqual([
        { t: 0, kind: 'zone', note: 62, sample, start: 0, frames: 9600, semis: 2, gain: 1 },
        { t: 0, kind: 'on', note: 62, vel: 1 },
      ]);
    } finally {
      planner.free();
    }
  });

  it('returns independent bit-identical buffers for identity operations on a subarray', () => {
    const input = Float32Array.of(7, -0, 0.125, -0.5, 0.75, 8).subarray(1, 5);
    for (const pcm of [wasm.resample(input, 48000, 48000), wasm.stretch(input, 1.0000001, 48000)]) {
      expect(pcm.buffer).not.toBe(input.buffer);
      expect(new Uint32Array(pcm.buffer)).toEqual(new Uint32Array(input.buffer, input.byteOffset, input.length));
      pcm[1] = 0;
      expect(input[1]).toBe(0.125);
    }
  });

  it('rejects a truncated region before resolving its note and accepts the complete row', () => {
    const metadata = Float64Array.of(480, 9600, 174, 1, 87);
    expect(wasm.audio_zone(metadata.subarray(0, -1), [], 60, 87, 48000)).toHaveLength(0);
    expect(wasm.audio_zone(metadata, [], 60, 87, 48000)).toEqual(Float64Array.of(1, 960, 19200, 0));
  });

  it('bounds complete keymap rows and returns no zone for an unmapped key', () => {
    const rows = Array.from({ length: MAX_ZONES + 1 }, (_, i) => [i, 9600, 60, 55, 65, 480, 0, 0, 1, 0, 0]);
    const packed = Float64Array.from(rows.flat());
    const full = packed.subarray(0, MAX_ZONES * rows[0]!.length);
    expect(wasm.check_zones(packed)).toBe('bad keymap zones');
    expect(wasm.check_zones(full.subarray(0, -1))).toBe('bad keymap zones');
    expect(wasm.check_zones(full)).toBeUndefined();
    const missing = wasm.key_indices(full, 66, 1);
    expect(wasm.key_zone(full, missing, 66, 0, false, 48000)).toHaveLength(0);
    const matches = wasm.key_indices(full, 65, 1);
    expect(wasm.key_zone(full, matches, 65, MAX_ZONES - 1, false, 48000))
      .toEqual(Float64Array.of(MAX_ZONES - 1, 480, 9600, 5));
  });
});
