import type { Zone } from '@wubl/protocol';
import * as samples from './generated/engine.js';
import { sampleNumber, sampleZone } from './sample-zone.ts';

/**
 * Audio clips (issue #25). A clip with `audio` plays a stored sample through
 * the track's sampler module: its notes trigger zones of the sample. Without
 * slices, every note plays the whole region, transposed by `pitch - 60`.
 * With slices, note 36 + i plays slice i (like drum voices).
 *
 * Sample bytes never live in the project: `sample` is a content address
 * (`sha256:<hex>`) into the studio's sample store, so undo, history and the
 * project file stay small, and export reads the same bytes as playback.
 */
export interface AudioClip {
  /** Content address of the source sample. */
  readonly sample: string;
  /** First frame of the region, in frames of the source sample. */
  readonly start: number;
  /** Region length in frames (> 0). */
  readonly frames: number;
  /** Clip gain in dB. */
  readonly gain: number;
  readonly reverse?: boolean;
  /** Slice points, frames from `start`, ascending, the first is 0. Absent: unsliced. */
  readonly slices?: readonly number[];
  /** Tempo the source was played at, for warping (detected on import, editable). */
  readonly bpm: number;
  /** Warp to the song tempo: play `stretched` when it was rendered for the song's tempo. */
  readonly warp?: boolean;
  /** An offline time-stretched copy of the whole source, rendered for `bpm` (the song tempo then). */
  readonly stretched?: { readonly sample: string; readonly bpm: number };
}

export const SAMPLE_ID = /^sha256:[0-9a-f]{64}$/;
/**
 * Samples are stored at 48 kHz whatever the studio runs at, and every frame
 * count in `AudioClip` is at this rate. The shell resamples a sample once when
 * it hands it to a device at another rate, and `zoneFor` scales.
 */
export const SAMPLE_RATE = 48000;
/** One sample is at most ten minutes at 48 kHz. */
export const MAX_SAMPLE_FRAMES = 10 * 60 * 48000;
export const MAX_SLICES = 64;
/** Note that plays an unsliced region untransposed, and the first slice's note. */
export const ROOT_NOTE = 60;
export const SLICE_NOTE = 36;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validate an untrusted `clip.audio`. Returns a reason on failure. */
export function checkAudio(a: unknown): string | null {
  if (typeof a !== 'object' || a === null) return 'bad audio';
  const o = a as Record<string, unknown>;
  if (typeof o.sample !== 'string' || !SAMPLE_ID.test(o.sample)) return 'bad audio sample';
  const why = samples.check_region(sampleNumber(o.start), sampleNumber(o.frames), sampleNumber(o.bpm), sampleNumber(o.gain, 0));
  if (why) return why;
  if (o.slices !== undefined && (!Array.isArray(o.slices) || o.slices.length > MAX_SLICES || !o.slices.every(finite))) return 'bad audio slices';
  if (o.stretched !== undefined) {
    const s = o.stretched as Record<string, unknown> | null;
    if (!s || typeof s.sample !== 'string' || !SAMPLE_ID.test(s.sample) || !finite(s.bpm)) return 'bad audio stretch';
  }
  return null;
}

/** Fill defaults and tidy a checked `clip.audio`. */
export function normalizeAudio(a: AudioClip): AudioClip {
  const region = samples.normalize_region(a.start, a.frames, a.gain, new Float64Array(a.slices ?? []));
  return {
    sample: a.sample,
    start: region[0]!,
    frames: region[1]!,
    gain: region[2]!,
    bpm: a.bpm,
    ...(a.reverse === true ? { reverse: true } : {}),
    ...(region.length > 4 ? { slices: Array.from(region.subarray(3)) } : {}),
    ...(a.warp === true ? { warp: true } : {}),
    ...(a.stretched ? { stretched: { sample: a.stretched.sample, bpm: a.stretched.bpm } } : {}),
  };
}

/** Sorted, unique, in [0, frames), starting at 0, at most MAX_SLICES. */
export function normalizeSlices(s: readonly number[], frames: number): number[] {
  return Array.from(samples.normalize_slices(new Float64Array(s), frames));
}

/** Time-stretch factor of a warped clip at `songBpm` (> 1 = longer), or 1 unwarped. */
export function warpRatio(a: AudioClip, songBpm: number): number {
  return samples.warp_ratio(!!a.warp, a.bpm, songBpm);
}

/**
 * The zone note `pitch` plays in an audio clip, at song tempo `songBpm`.
 * A warped clip plays its stretched copy when it was rendered for this tempo;
 * otherwise (not rendered yet, or rendered for an old tempo) the source, at its
 * own speed, so playback never waits for a stretch.
 */
export function zoneFor(a: AudioClip, pitch: number, songBpm: number, sampleRate = SAMPLE_RATE): Zone | null {
  const metadata = [a.start, a.frames, a.bpm, a.warp ? 1 : 0, a.stretched?.bpm ?? NaN];
  const zone = samples.audio_zone(metadata, new Float64Array(a.slices ?? []), pitch, songBpm, sampleRate);
  if (!zone.length) return null;
  return sampleZone(zone, zone[0] ? a.stretched!.sample : a.sample, a.gain, a.reverse);
}

/** Ticks per frame of audio played at `bpm`. */
export function ticksPerFrame(bpm: number, sampleRate: number): number {
  return samples.ticks_per_frame(bpm, sampleRate);
}

/**
 * The notes an audio clip starts with: unsliced, one note on the root for the
 * whole clip; sliced, one note per slice where it falls in the source at the
 * clip's tempo (warped: the song tempo, so the slices land on the grid).
 */
export function audioNotes(a: AudioClip, lengthTicks: number, songBpm: number) {
  const triples = samples.audio_notes(a.frames, new Float64Array(a.slices ?? []), lengthTicks, !!a.warp, a.bpm, songBpm);
  const notes: { tick: number; dur: number; pitch: number; vel: number }[] = [];
  for (let i = 0; i < triples.length; i += 3) {
    notes.push({ tick: triples[i]!, dur: triples[i + 1]!, pitch: triples[i + 2]!, vel: 1 });
  }
  return notes;
}

/** Clip length for an audio region: whole bars at the clip's tempo (at least one). */
export function audioBars(frames: number, bpm: number): number {
  return samples.audio_bars(frames, bpm);
}

/**
 * Guess a tempo for a region: the tempo in [80, 180) at which it lasts a
 * whole number of bars (1, 2, 4, 8 or 16), the closest to 120.
 */
export function guessBpm(frames: number): number {
  return samples.guess_bpm(frames);
}

/** `n` equal slices of `frames`. */
export function gridSlices(frames: number, n: number): number[] {
  return Array.from(samples.grid_slices(frames, n));
}

/**
 * Onsets in a mono signal: a rise in short-window energy over the recent
 * average, at least `minGap` seconds apart, strongest first up to `max`, then
 * sorted. Always includes 0. Deterministic.
 */
export function transientSlices(mono: Float32Array, max = 16, minGap = 0.06, sampleRate = SAMPLE_RATE): number[] {
  return Array.from(samples.transient_slices(mono, max, minGap, sampleRate));
}

/**
 * Offline time-stretch of interleaved stereo PCM by `ratio` (2 = twice as
 * long), keeping pitch: WSOLA with 40 ms Hann windows at 50% overlap, each
 * grain aligned within ±10 ms to the best cross-correlation with the previous
 * output. Deterministic, so the same input always gives the same bytes.
 */
export function stretch(pcm: Float32Array, ratio: number, sampleRate = SAMPLE_RATE): Float32Array {
  // The no-op stretch must still return an independent transfer buffer.
  return Math.abs(ratio - 1) < 1e-6 ? pcm.slice() : samples.stretch(pcm, ratio, sampleRate);
}

/** Mix interleaved stereo to mono. */
export function toMono(pcm: Float32Array): Float32Array {
  return samples.to_mono(pcm);
}

/** Content address of interleaved stereo f32 PCM. */
export async function sampleId(pcm: Float32Array): Promise<string> {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return `sha256:${[...d].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Linear resample of interleaved stereo PCM from rate `from` to rate `to`. */
export function resample(pcm: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return pcm;
  const output = samples.resample(pcm, from, to);
  if (!output.length && Math.floor(pcm.length / 2) * to / from > 0) {
    throw new RangeError(`Invalid typed array length: ${Math.round(Math.floor(pcm.length / 2) * to / from) * 2}`);
  }
  // Without a complete frame the old reader saw undefined for both channels.
  // Keep the host's NaN payload for byte-identical content addresses.
  if (pcm.length < 2) output.fill(Number(undefined));
  return output;
}
