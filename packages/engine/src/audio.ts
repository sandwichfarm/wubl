import type { Zone } from '@wubl/protocol';
import { PPQ, TICKS_PER_BAR } from './time.ts';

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
  if (!finite(o.start) || o.start < 0 || !finite(o.frames) || o.frames <= 0 || o.frames > MAX_SAMPLE_FRAMES) return 'bad audio region';
  if (!finite(o.bpm) || o.bpm < 20 || o.bpm > 999) return 'bad audio bpm';
  if (o.gain !== undefined && !finite(o.gain)) return 'bad audio gain';
  if (o.slices !== undefined && (!Array.isArray(o.slices) || o.slices.length > MAX_SLICES || !o.slices.every(finite))) return 'bad audio slices';
  if (o.stretched !== undefined) {
    const s = o.stretched as Record<string, unknown> | null;
    if (!s || typeof s.sample !== 'string' || !SAMPLE_ID.test(s.sample) || !finite(s.bpm)) return 'bad audio stretch';
  }
  return null;
}

/** Fill defaults and tidy a checked `clip.audio`. */
export function normalizeAudio(a: AudioClip): AudioClip {
  const frames = Math.max(1, Math.round(a.frames));
  const slices = a.slices ? normalizeSlices(a.slices, frames) : undefined;
  return {
    sample: a.sample,
    start: Math.max(0, Math.round(a.start)),
    frames,
    gain: finite(a.gain) ? Math.min(24, Math.max(-70, a.gain)) : 0,
    bpm: a.bpm,
    ...(a.reverse === true ? { reverse: true } : {}),
    ...(slices && slices.length > 1 ? { slices } : {}),
    ...(a.warp === true ? { warp: true } : {}),
    ...(a.stretched ? { stretched: { sample: a.stretched.sample, bpm: a.stretched.bpm } } : {}),
  };
}

/** Sorted, unique, in [0, frames), starting at 0, at most MAX_SLICES. */
export function normalizeSlices(s: readonly number[], frames: number): number[] {
  const out = [...new Set(s.map((x) => Math.round(x)).filter((x) => x >= 0 && x < frames))].sort((a, b) => a - b);
  if (out[0] !== 0) out.unshift(0);
  return out.slice(0, MAX_SLICES);
}

/** Time-stretch factor of a warped clip at `songBpm` (> 1 = longer), or 1 unwarped. */
export function warpRatio(a: AudioClip, songBpm: number): number {
  return a.warp ? a.bpm / songBpm : 1;
}

/**
 * The zone note `pitch` plays in an audio clip, at song tempo `songBpm`.
 * A warped clip plays its stretched copy when it was rendered for this tempo;
 * otherwise (not rendered yet, or rendered for an old tempo) the source, at its
 * own speed, so playback never waits for a stretch.
 */
export function zoneFor(a: AudioClip, pitch: number, songBpm: number, sampleRate = SAMPLE_RATE): Zone | null {
  let lo = 0;
  let hi = a.frames;
  let semis = pitch - ROOT_NOTE;
  if (a.slices && a.slices.length > 1) {
    const i = pitch - SLICE_NOTE;
    if (i < 0 || i >= a.slices.length) return null;
    lo = a.slices[i]!;
    hi = a.slices[i + 1] ?? a.frames;
    semis = 0;
  }
  const gain = Math.pow(10, a.gain / 20);
  const st = a.warp && a.stretched && Math.abs(a.stretched.bpm - songBpm) < 1e-6 ? a.stretched : null;
  const r = (st ? a.bpm / st.bpm : 1) * (sampleRate / SAMPLE_RATE);
  const sample = st ? st.sample : a.sample;
  const start = Math.round((a.start + lo) * r);
  const frames = Math.max(1, Math.round((hi - lo) * r));
  return { sample, start, frames, semis, gain, ...(a.reverse ? { reverse: true } : {}) };
}

/** Ticks per frame of audio played at `bpm`. */
export function ticksPerFrame(bpm: number, sampleRate: number): number {
  return (bpm / 60) * PPQ / sampleRate;
}

/**
 * The notes an audio clip starts with: unsliced, one note on the root for the
 * whole clip; sliced, one note per slice where it falls in the source at the
 * clip's tempo (warped: the song tempo, so the slices land on the grid).
 */
export function audioNotes(a: AudioClip, lengthTicks: number, songBpm: number) {
  if (!a.slices || a.slices.length < 2) return [{ tick: 0, dur: lengthTicks, pitch: ROOT_NOTE, vel: 1 }];
  const tpf = ticksPerFrame(a.warp ? a.bpm : songBpm, SAMPLE_RATE);
  const notes: { tick: number; dur: number; pitch: number; vel: number }[] = [];
  for (let i = 0; i < a.slices.length; i++) {
    const tick = Math.round(a.slices[i]! * tpf);
    const end = Math.round((a.slices[i + 1] ?? a.frames) * tpf);
    if (tick >= lengthTicks) break;
    notes.push({ tick, dur: Math.max(1, Math.min(end, lengthTicks) - tick), pitch: SLICE_NOTE + i, vel: 1 });
  }
  return notes;
}

/** Clip length for an audio region: whole bars at the clip's tempo (at least one). */
export function audioBars(frames: number, bpm: number): number {
  const ticks = frames * ticksPerFrame(bpm, SAMPLE_RATE);
  return Math.max(1, Math.round(ticks / TICKS_PER_BAR));
}

/**
 * Guess a tempo for a region: the tempo in [80, 180) at which it lasts a
 * whole number of bars (1, 2, 4, 8 or 16), the closest to 120.
 */
export function guessBpm(frames: number): number {
  const secs = frames / SAMPLE_RATE;
  let best = 120;
  let bestD = Infinity;
  for (const bars of [1, 2, 4, 8, 16]) {
    const bpm = (bars * 4 * 60) / secs;
    if (bpm < 80 || bpm >= 180) continue;
    const d = Math.abs(bpm - 120);
    if (d < bestD) { bestD = d; best = bpm; }
  }
  return bestD === Infinity ? 120 : Math.round(best * 100) / 100;
}

/** `n` equal slices of `frames`. */
export function gridSlices(frames: number, n: number): number[] {
  const k = Math.max(1, Math.min(MAX_SLICES, Math.round(n)));
  return Array.from({ length: k }, (_, i) => Math.round((i * frames) / k));
}

/**
 * Onsets in a mono signal: a rise in short-window energy over the recent
 * average, at least `minGap` seconds apart, strongest first up to `max`, then
 * sorted. Always includes 0. Deterministic.
 */
export function transientSlices(mono: Float32Array, max = 16, minGap = 0.06, sampleRate = SAMPLE_RATE): number[] {
  const hop = 256;
  const n = Math.floor(mono.length / hop);
  if (n < 2) return [0];
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * hop, e = j + hop; j < e; j++) s += mono[j]! * mono[j]!;
    env[i] = Math.sqrt(s / hop);
  }
  const cands: { at: number; score: number }[] = [];
  let avg = env[0]!;
  for (let i = 1; i < n; i++) {
    const rise = env[i]! - Math.max(env[i - 1]!, avg);
    if (rise > 0.02 && env[i]! > avg * 1.6) cands.push({ at: i * hop, score: rise });
    avg = avg * 0.9 + env[i]! * 0.1;
  }
  cands.sort((a, b) => b.score - a.score || a.at - b.at);
  const gap = Math.round(minGap * sampleRate);
  const picked: number[] = [0];
  for (const c of cands) {
    if (picked.length >= max) break;
    if (picked.every((p) => Math.abs(p - c.at) >= gap)) picked.push(c.at);
  }
  return picked.sort((a, b) => a - b);
}

/**
 * Offline time-stretch of interleaved stereo PCM by `ratio` (2 = twice as
 * long), keeping pitch: WSOLA with 40 ms Hann windows at 50% overlap, each
 * grain aligned within ±10 ms to the best cross-correlation with the previous
 * output. Deterministic, so the same input always gives the same bytes.
 */
export function stretch(pcm: Float32Array, ratio: number, sampleRate = SAMPLE_RATE): Float32Array {
  const inFrames = pcm.length >> 1;
  const r = Math.min(4, Math.max(0.25, ratio));
  const outFrames = Math.max(1, Math.round(inFrames * r));
  if (Math.abs(r - 1) < 1e-6) return pcm.slice();
  const N = Math.max(64, Math.round(sampleRate * 0.04) & ~1);
  const Hs = N >> 1;
  const tol = Math.round(sampleRate * 0.01);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const out = new Float32Array((outFrames + N) * 2);
  const norm = new Float32Array(outFrames + N);
  const at = (f: number, c: number) => (f >= 0 && f < inFrames ? pcm[f * 2 + c]! : 0);
  let prev = 0; // input position of the previous grain
  for (let k = 0, o = 0; o < outFrames; k++, o += Hs) {
    const target = Math.round(o / r);
    let best = target;
    if (k > 0) {
      // Match the continuation of the previous grain (prev + Hs) against candidates around target.
      let bestC = -Infinity;
      const nat = prev + Hs;
      for (let d = -tol; d <= tol; d += 4) {
        const c0 = target + d;
        let c = 0;
        for (let i = 0; i < Hs; i += 4) c += (at(nat + i, 0) + at(nat + i, 1)) * (at(c0 + i, 0) + at(c0 + i, 1));
        if (c > bestC) { bestC = c; best = c0; }
      }
    }
    for (let i = 0; i < N; i++) {
      const w = win[i]!;
      const j = (o + i) * 2;
      out[j] = out[j]! + at(best + i, 0) * w;
      out[j + 1] = out[j + 1]! + at(best + i, 1) * w;
      norm[o + i] = norm[o + i]! + w;
    }
    prev = best;
  }
  const res = new Float32Array(outFrames * 2);
  for (let f = 0; f < outFrames; f++) {
    const g = norm[f]! > 1e-3 ? 1 / norm[f]! : 0;
    res[f * 2] = out[f * 2]! * g;
    res[f * 2 + 1] = out[f * 2 + 1]! * g;
  }
  return res;
}

/** Mix interleaved stereo to mono. */
export function toMono(pcm: Float32Array): Float32Array {
  const m = new Float32Array(pcm.length >> 1);
  for (let i = 0; i < m.length; i++) m[i] = (pcm[i * 2]! + pcm[i * 2 + 1]!) * 0.5;
  return m;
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
  const inF = pcm.length >> 1;
  const outF = Math.max(1, Math.round((inF * to) / from));
  const out = new Float32Array(outF * 2);
  const step = from / to;
  for (let f = 0; f < outF; f++) {
    const x = f * step;
    const i = Math.floor(x);
    const fr = x - i;
    const j = Math.min(inF - 1, i + 1);
    const a = Math.min(inF - 1, i);
    out[f * 2] = pcm[a * 2]! * (1 - fr) + pcm[j * 2]! * fr;
    out[f * 2 + 1] = pcm[a * 2 + 1]! * (1 - fr) + pcm[j * 2 + 1]! * fr;
  }
  return out;
}
