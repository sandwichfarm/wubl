/**
 * Sample edits (issue #47), pure: find silence and zero crossings, and make edited copies (fades, normalise,
 * trim, pitch shift that keeps the length, reverse). Input and output are interleaved stereo at 48 kHz.
 * Trimming and snapping a clip never copy PCM: they move the clip's region (`clip.audio.start/frames`).
 */
import { resample, SAMPLE_RATE, stretch } from '@wubl/engine';

/** First and last frame (exclusive) where either channel rises above `db` dBFS; the whole sample when silent. */
export function soundBounds(pcm: Float32Array, start = 0, frames = pcm.length >> 1, db = -60): { start: number; end: number } {
  const th = Math.pow(10, db / 20), end = Math.min(pcm.length >> 1, start + frames);
  let a = start; while (a < end && Math.abs(pcm[a * 2]!) < th && Math.abs(pcm[a * 2 + 1]!) < th) a++;
  if (a >= end) return { start, end };
  let b = end; while (b > a && Math.abs(pcm[(b - 1) * 2]!) < th && Math.abs(pcm[(b - 1) * 2 + 1]!) < th) b--;
  return { start: a, end: b };
}

/**
 * The zero crossing of the mono sum nearest `frame`, looking at most `radius` frames either way (and, with
 * `dir`, only that way). A frame that is already silent counts. Returns `frame` when there is none in reach.
 */
export function zeroCrossing(pcm: Float32Array, frame: number, radius = 240, dir: -1 | 0 | 1 = 0): number {
  const n = pcm.length >> 1;
  const m = (i: number) => pcm[i * 2]! + pcm[i * 2 + 1]!;
  const at = (i: number) => i > 0 && i < n && (m(i) === 0 || Math.sign(m(i)) !== Math.sign(m(i - 1)));
  for (let d = 0; d <= radius; d++) {
    if (dir <= 0 && frame - d >= 0 && at(frame - d)) return frame - d;
    if (dir >= 0 && frame + d < n && at(frame + d)) return frame + d;
  }
  return frame;
}

/** Snap one trim edge to the nearest crossing allowed by the other edge. */
export function snapTrimEdge(pcm: Float32Array, frame: number, min: number, max: number): number {
  const edge = Math.max(min, Math.min(max, frame));
  const radius = Math.round(SAMPLE_RATE * 0.005);
  const left = zeroCrossing(pcm, edge, Math.min(radius, edge - min), -1);
  const right = zeroCrossing(pcm, edge, Math.min(radius, max - edge), 1);
  if (left === edge) return right;
  if (right === edge) return left;
  return edge - left <= right - edge ? left : right;
}

/** A clip region with silence trimmed off both ends (a little kept before the sound) and/or ends on zero crossings. */
export function tidyRegion(pcm: Float32Array, start: number, frames: number, opts: { silence?: boolean; snap?: boolean; db?: number; padMs?: number }): { start: number; frames: number } {
  let a = start, b = Math.min(pcm.length >> 1, start + frames);
  if (opts.silence) {
    const s = soundBounds(pcm, a, b - a, opts.db ?? -60);
    const pad = Math.round(((opts.padMs ?? 2) * SAMPLE_RATE) / 1000);
    a = Math.max(a, s.start - pad);
    b = Math.min(b, s.end + pad * 4);
  }
  if (opts.snap) {
    a = zeroCrossing(pcm, a, 240, -1);
    b = zeroCrossing(pcm, b, 240, 1);
  }
  return { start: a, frames: Math.max(1, b - a) };
}

export interface EditOps {
  /** Cut silence (below −60 dBFS) off both ends. */
  readonly trim_silence?: boolean;
  /** Keep only this region (seconds) first. */
  readonly start_seconds?: number;
  readonly length_seconds?: number;
  /** Move region ends to zero crossings. */
  readonly snap?: boolean;
  readonly fade_in_ms?: number;
  readonly fade_out_ms?: number;
  /** Fade shape: linear, or equal-power (smooth). */
  readonly fade_curve?: 'linear' | 'smooth';
  /** Peak level to normalise to, dBFS. */
  readonly normalize_db?: number;
  /** Transpose by semitones keeping the length (time-stretch, then resample). */
  readonly pitch_semis?: number;
  readonly reverse?: boolean;
}

/** Words for what an edit did, e.g. "trim, fade 5/40 ms, −1 dB, +3 st". */
export function describeOps(o: EditOps): string {
  const out: string[] = [];
  if (o.start_seconds !== undefined || o.length_seconds !== undefined) out.push('region');
  if (o.trim_silence) out.push('trim');
  if (o.snap) out.push('snap');
  if (o.fade_in_ms || o.fade_out_ms) out.push(`fade ${o.fade_in_ms ?? 0}/${o.fade_out_ms ?? 0} ms`);
  if (o.normalize_db !== undefined) out.push(`${o.normalize_db > 0 ? '+' : ''}${o.normalize_db} dB`);
  if (o.pitch_semis) out.push(`${o.pitch_semis > 0 ? '+' : ''}${o.pitch_semis} st`);
  if (o.reverse) out.push('reverse');
  return out.join(', ') || 'copy';
}

/** Stretch keeping pitch (`ratio` 2 = twice as long): the engine's, or the studio's worker. */
export type Stretcher = (pcm: Float32Array, ratio: number) => Float32Array | Promise<Float32Array>;

/** Apply edits in a fixed order: region, trim, snap, pitch, reverse, fades, normalise. */
export async function applyEdits(src: Float32Array, o: EditOps, stretcher: Stretcher = stretch): Promise<Float32Array> {
  const total = src.length >> 1;
  let a = 0, b = total;
  if (o.start_seconds !== undefined) a = Math.min(total - 1, Math.max(0, Math.round(o.start_seconds * SAMPLE_RATE)));
  if (o.length_seconds !== undefined) b = Math.min(total, a + Math.max(1, Math.round(o.length_seconds * SAMPLE_RATE)));
  const r = tidyRegion(src, a, b - a, { silence: o.trim_silence, snap: o.snap });
  let pcm: Float32Array = src.slice(r.start * 2, (r.start + r.frames) * 2);
  if (o.pitch_semis) {
    const ratio = Math.pow(2, o.pitch_semis / 12);
    // Stretch by the ratio (same pitch, longer), then play it back faster by the ratio: same length, new pitch.
    const long = await stretcher(pcm, ratio);
    pcm = resample(long, Math.round(SAMPLE_RATE * ratio), SAMPLE_RATE);
  }
  if (o.reverse) {
    const n = pcm.length >> 1, out = new Float32Array(pcm.length);
    for (let i = 0; i < n; i++) { out[i * 2] = pcm[(n - 1 - i) * 2]!; out[i * 2 + 1] = pcm[(n - 1 - i) * 2 + 1]!; }
    pcm = out;
  }
  const n = pcm.length >> 1;
  const shape = (x: number) => (o.fade_curve === 'smooth' ? Math.sin((x * Math.PI) / 2) : x);
  const fin = Math.min(n, Math.round(((o.fade_in_ms ?? 0) * SAMPLE_RATE) / 1000));
  for (let i = 0; i < fin; i++) { const g = shape(i / fin); pcm[i * 2] = pcm[i * 2]! * g; pcm[i * 2 + 1] = pcm[i * 2 + 1]! * g; }
  const fout = Math.min(n, Math.round(((o.fade_out_ms ?? 0) * SAMPLE_RATE) / 1000));
  for (let i = 0; i < fout; i++) { const g = shape(i / fout), j = n - 1 - i; pcm[j * 2] = pcm[j * 2]! * g; pcm[j * 2 + 1] = pcm[j * 2 + 1]! * g; }
  if (o.normalize_db !== undefined) {
    let pk = 0;
    for (let i = 0; i < pcm.length; i++) pk = Math.max(pk, Math.abs(pcm[i]!));
    if (pk > 1e-6) { const g = Math.pow(10, o.normalize_db / 20) / pk; for (let i = 0; i < pcm.length; i++) pcm[i] = pcm[i]! * g; }
  }
  return pcm;
}
