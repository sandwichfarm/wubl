import type { DeviceDefinition, DeviceEvent, ReportEntry } from '@wubl/device';
import { DeviceSession } from '@wubl/device/verify';
import { definition } from '../src/device.ts';
import { MODELS } from '../src/models.ts';

export const SR = 48000;
export const at = (s: number): number => Math.round(s * SR);
export const on = (t: number, note: number, vel: number): DeviceEvent => ({ t: at(t), kind: 'on', note, vel });
export const off = (t: number, note: number): DeviceEvent => ({ t: at(t), kind: 'off', note });
export const fx = (t: number, note: number, id: string, value: number): DeviceEvent => ({ t: at(t), kind: 'fx', note, id, value });
export const param = (t: number, id: string, value: number): DeviceEvent => ({ t: at(t), kind: 'param', id, value });
export const model = (title: string): number => { const i = MODELS.findIndex((m) => m.title === title); if (i < 0) throw new Error(title); return i; };

/** BREATH with some defaults changed (how a test sets a patch). */
export const withDefaults = (set: Record<string, number>): DeviceDefinition =>
  ({ ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });

/** Report entries (protocol 0.6 `report` messages, inferred included) from the last `play`. */
export let lastReport: ReportEntry[] = [];

/** Render the events through the protocol in 512-frame blocks; mono (L+R)/2. Collects the reports sent. */
export function play(events: DeviceEvent[], seconds: number, set: Record<string, number> = {}): Float64Array {
  const order: Record<string, number> = { param: 0, fx: 1, off: 2, on: 3 };
  const evs = events.slice().sort((a, b) => a.t - b.t || (order[a.kind] ?? 4) - (order[b.kind] ?? 4));
  const s = new DeviceSession(definition, { params: set });
  const total = Math.round(seconds * SR);
  const out = new Float64Array(total);
  let ei = 0;
  while (s.frame < total) {
    const from = s.frame; const n = Math.min(512, total - from);
    const block: DeviceEvent[] = [];
    while (ei < evs.length && evs[ei]!.t < from + n) block.push(evs[ei++]!);
    const pcm = s.block(n, block);
    for (let i = 0; i < n; i++) out[from + i] = (pcm[i * 2]! + pcm[i * 2 + 1]!) * 0.5;
  }
  lastReport = s.replies.flatMap((m) => (m.type === 'report' ? [...(m as unknown as { entries: ReportEntry[] }).entries] : []));
  return out;
}

export function rms(x: ArrayLike<number>, from: number, to: number): number { let s = 0; for (let i = from; i < to; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, to - from)); }
export const dB = (x: number): number => 20 * Math.log10(Math.max(1e-15, x));

/** Hann windows by length (cached: the analysis runs many bins over one window). */
const hann = new Map<number, Float64Array>();
function windowOf(n: number): Float64Array {
  let w = hann.get(n);
  if (!w) { w = new Float64Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); hann.set(n, w); }
  return w;
}
/** Magnitude of the Hann-windowed DFT of x[from, from+n) at f Hz (Goertzel: no trigonometry per sample). */
export function mag(x: ArrayLike<number>, from: number, n: number, f: number): number {
  const w = windowOf(n); const c = 2 * Math.cos((2 * Math.PI * f) / SR);
  let s1 = 0; let s2 = 0;
  for (let i = 0; i < n; i++) { const s0 = x[from + i]! * w[i]! + c * s1 - s2; s2 = s1; s1 = s0; }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2));
}
/** Level (dB) of harmonic k of f (the strongest bin within ±1.5%). */
export function harmonic(x: ArrayLike<number>, from: number, n: number, f: number, k: number): number {
  let m = 0; for (let j = -6; j <= 6; j++) m = Math.max(m, mag(x, from, n, k * f * (1 + j * 0.0025)));
  return dB(m);
}
/** Pitch in cents relative to f, by normalised autocorrelation around the period (the fundamental's lag). */
export function cents(x: ArrayLike<number>, from: number, n: number, f: number): number {
  const T = SR / f; let e0 = 0; for (let i = 0; i < n; i++) e0 += x[from + i]! * x[from + i]!;
  const cor = (l: number): number => { let s = 0; let e1 = 0; for (let i = 0; i < n; i++) { s += x[from + i]! * x[from + i + l]!; e1 += x[from + i + l]! * x[from + i + l]!; } return s / Math.sqrt(e0 * e1 + 1e-30); };
  const lo = Math.floor(T * 0.94); const hi = Math.ceil(T * 1.06);
  let bl = lo; let bc = -2;
  for (let l = lo; l <= hi; l++) { const c = cor(l); if (c > bc) { bc = c; bl = l; } }
  const a = cor(bl - 1); const b = bc; const c = cor(bl + 1);
  const d = (a - c) / (2 * (a - 2 * b + c) || 1);
  return 1200 * Math.log2(T / (bl + d));
}
/**
 * Is the note sounding in its own register? A note an octave or a twelfth up (the bore's second or third
 * mode) still repeats every period, so `cents` alone cannot tell: it also repeats every half or third of
 * one. Returns the best normalised autocorrelation at T/2 and T/3 (near 1: the wrong register).
 */
export function upperRegister(x: ArrayLike<number>, from: number, n: number, f: number): number {
  const T = SR / f;
  const cor = (l: number): number => { let s = 0; let e0 = 0; let e1 = 0; for (let i = 0; i < n; i++) { const a = x[from + i]!; const b = x[from + i + l]!; s += a * b; e0 += a * a; e1 += b * b; } return s / Math.sqrt(e0 * e1 + 1e-30); };
  let best = -1;
  for (const k of [2, 3]) for (let l = Math.floor((T / k) * 0.97); l <= Math.ceil((T / k) * 1.03); l++) best = Math.max(best, cor(l));
  return best;
}
/** Energy in [lo, hi) Hz by a band-limited DFT sum (step 10 Hz). */
export function band(x: ArrayLike<number>, from: number, n: number, lo: number, hi: number): number {
  let e = 0; for (let f = lo; f < hi; f += 10) { const m = mag(x, from, n, f); e += m * m; }
  return e;
}
