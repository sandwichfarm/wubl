import { harness } from '@wubl/device/conformance';
import type { DeviceDefinition, DeviceEvent } from '@wubl/device';
import { definition } from '../src/device.ts';

export const SR = 48000;
export const B = 512;
/** The brass with some defaults changed (how tests set a patch). */
export const withDefaults = (set: Record<string, number>): DeviceDefinition =>
  ({ ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });

/** Render `seconds` of the events; returns mono (L+R)/2 and the stereo channels. */
export function play(events: DeviceEvent[], seconds: number, set: Record<string, number> = {}): { mono: Float64Array; L: Float64Array; R: Float64Array } {
  const h = harness(withDefaults(set));
  const blocks = Math.ceil((seconds * SR) / B);
  const L = new Float64Array(blocks * B); const R = new Float64Array(blocks * B); const mono = new Float64Array(blocks * B);
  for (let b = 0; b < blocks; b++) {
    const pcm = h.render(events.filter((e) => e.t >= b * B && e.t < (b + 1) * B));
    for (let i = 0; i < B; i++) { L[b * B + i] = pcm[i * 2]!; R[b * B + i] = pcm[i * 2 + 1]!; mono[b * B + i] = (pcm[i * 2]! + pcm[i * 2 + 1]!) / 2; }
  }
  return { mono, L, R };
}
export const at = (s: number): number => Math.round(s * SR);
export function rms(x: Float64Array, from: number, to: number): number { let s = 0; for (let i = from; i < to; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, to - from)); }
export const dB = (x: number): number => 20 * Math.log10(Math.max(1e-12, x));

/** Render with reports: the mono mix and every report entry the device sent. */
export function playReports(events: DeviceEvent[], seconds: number, set: Record<string, number> = {}): { mono: Float64Array; entries: { kind: string; detail: string; note?: number; frame?: number }[] } {
  const h = harness(withDefaults(set));
  const blocks = Math.ceil((seconds * SR) / B);
  const mono = new Float64Array(blocks * B);
  const entries: { kind: string; detail: string; note?: number; frame?: number }[] = [];
  for (let b = 0; b < blocks; b++) {
    const before = h.out.length;
    const pcm = h.render(events.filter((e) => e.t >= b * B && e.t < (b + 1) * B));
    for (const m of h.out.slice(before)) if (m.type === 'report') entries.push(...m.entries);
    for (let i = 0; i < B; i++) mono[b * B + i] = (pcm[i * 2]! + pcm[i * 2 + 1]!) / 2;
  }
  return { mono, entries };
}

/** Amplitude of harmonic `k` of `f0` over [from, to) (Hann-windowed DFT bin). */
export function harmonic(x: Float64Array, from: number, to: number, hz: number): number {
  const n = to - from; const w = (2 * Math.PI * hz) / SR;
  let re = 0, im = 0;
  for (let i = 0; i < n; i++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); re += x[from + i]! * h * Math.cos(w * i); im -= x[from + i]! * h * Math.sin(w * i); }
  return (Math.hypot(re, im) * 4) / n;
}

/** Share of the energy in [from, to) on the harmonics of `f0` (near 1: the note sounds; a jump to another
 * resonance leaves most energy between them). The fundamental is measured within ±80 cents of `near`. */
export function onPitch(x: Float64Array, from: number, to: number, near: number): number {
  const f0 = pitchNear(x, from, to, near);
  let e = 0; for (let i = from; i < to; i++) e += x[i]! * x[i]!;
  e = (e / (to - from)) * 2;
  let hsum = 0; for (let k = 1; k * f0 < 8000; k++) hsum += harmonic(x, from, to, k * f0) ** 2;
  return hsum / Math.max(1e-30, e);
}

/** Fundamental near `f0` (within ±80 cents), by the autocorrelation peak over that lag range. */
export function pitchNear(x: Float64Array, from: number, to: number, f0: number): number {
  const lo = Math.floor(SR / (f0 * 2 ** (80 / 1200))); const hi = Math.ceil(SR / (f0 * 2 ** (-80 / 1200)));
  const n = to - from - hi - 2;
  const ac = (lag: number) => { let s = 0; for (let i = 0; i < n; i++) s += x[from + i]! * x[from + i + lag]!; return s; };
  let best = lo, bv = -Infinity;
  for (let lag = lo; lag <= hi; lag++) { const v = ac(lag); if (v > bv) { bv = v; best = lag; } }
  const a = ac(best - 1), b = bv, c = ac(best + 1);
  const d = a - 2 * b + c;
  const off = best > lo && best < hi && d < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / d)) : 0;
  return SR / (best + off);
}

/** Spectral centroid (Hz) of harmonics 1..32 of the fundamental (measured within ±80 cents of `near`: at
 * the 30th harmonic a few cents off would miss the bin). */
export function centroid(x: Float64Array, from: number, to: number, near: number): number {
  const f0 = pitchNear(x, from, to, near);
  let s = 0, w = 0;
  for (let k = 1; k <= 32 && k * f0 < 12000; k++) { const a = harmonic(x, from, to, k * f0) ** 2; s += a * k * f0; w += a; }
  return s / Math.max(1e-30, w);
}

export const cents = (a: number, b: number): number => 1200 * Math.log2(a / b);
export const hzOf = (n: number): number => 440 * 2 ** ((n - 69) / 12);

/** Share of the energy between half the note and 6.5× it that lies on the note's harmonics 1–6 (within
 * ±3 bins). The band leaves out the upper harmonics, where vibrato and breath noise spread energy, but a
 * note that has jumped to another resonance (or an octave) puts most of its low energy elsewhere. */
export function lowShare(x: Float64Array, from: number, to: number, near: number): number {
  const f0 = pitchNear(x, from, to, near);
  const n = to - from; const bin = SR / n;
  const win = new Float64Array(n); for (let i = 0; i < n; i++) win[i] = (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)) * x[from + i]!;
  let band = 0, on = 0;
  for (let b = Math.ceil((0.5 * f0) / bin); b * bin <= 6.5 * f0; b++) {
    const w = (2 * Math.PI * b) / n; let re = 0, im = 0;
    for (let i = 0; i < n; i++) { re += win[i]! * Math.cos(w * i); im -= win[i]! * Math.sin(w * i); }
    const pw = re * re + im * im; band += pw;
    const k = Math.round((b * bin) / f0);
    if (k >= 1 && k <= 6 && Math.abs(b * bin - k * f0) <= 3 * bin) on += pw;
  }
  return on / Math.max(1e-30, band);
}

/** Broadband spectral centroid (Hz) over 40 Hz–8 kHz, in 20 Hz steps (for mixes of slightly different pitches). */
export function broadCentroid(x: Float64Array, from: number, to: number): number {
  const n = to - from; let s = 0, w = 0;
  const win = new Float64Array(n); for (let i = 0; i < n; i++) win[i] = (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)) * x[from + i]!;
  for (let f = 40; f <= 8000; f += 20) {
    const k = (2 * Math.PI * f) / SR; let re = 0, im = 0;
    for (let i = 0; i < n; i++) { re += win[i]! * Math.cos(k * i); im -= win[i]! * Math.sin(k * i); }
    const p = re * re + im * im; s += p * f; w += p;
  }
  return s / Math.max(1e-30, w);
}

/** Strongest odd harmonic (1, 3, 5) of the note against the strongest even one (2, 4, 6), in dB. A note
 * that has jumped up an octave (partial n to 2n) has no odd harmonics of the written pitch left. */
export function oddVsEven(x: Float64Array, from: number, to: number, near: number): number {
  const f0 = pitchNear(x, from, to, near);
  const h = (k: number) => harmonic(x, from, to, k * f0);
  return dB(Math.max(h(1), h(3), h(5))) - dB(Math.max(h(2), h(4), h(6)));
}
