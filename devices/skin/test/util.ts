import { renderDevice, type Rendered } from '@wubl/device/verify';
import type { DeviceEvent } from '@wubl/device';
import { definition } from '../src/device.ts';

export const SR = 48000;
export const at = (s: number): number => Math.round(s * SR);
export const on = (t: number, note: number, vel: number): DeviceEvent => ({ t: at(t), kind: 'on', note, vel });
export const off = (t: number, note: number): DeviceEvent => ({ t: at(t), kind: 'off', note });
export const fx = (t: number, note: number, id: string, value: number): DeviceEvent => ({ t: at(t), kind: 'fx', note, id, value });
export const param = (t: number, id: string, value: number): DeviceEvent => ({ t: at(t), kind: 'param', id, value });

/** Render through the protocol; mono (L+R)/2 as Float64Array plus the stereo channels. */
export function play(events: DeviceEvent[], seconds: number, params: Record<string, number> = {}): { mono: Float64Array; r: Rendered } {
  const r = renderDevice(definition, events, { seconds, params });
  const mono = new Float64Array(r.L.length);
  for (let i = 0; i < mono.length; i++) mono[i] = (r.L[i]! + r.R[i]!) / 2;
  return { mono, r };
}
export function rms(x: ArrayLike<number>, from: number, to: number): number { let s = 0; const b = Math.min(x.length, to); for (let i = Math.max(0, from); i < b; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, b - from)); }
export function energy(x: ArrayLike<number>, from: number, to: number): number { let s = 0; for (let i = Math.max(0, from); i < Math.min(x.length, to); i++) s += x[i]! * x[i]!; return s; }
export const dB = (x: number): number => 20 * Math.log10(Math.max(1e-12, x));
/** Magnitude of the Hann-windowed DFT of x[from, from+n) at f Hz. */
export function mag(x: ArrayLike<number>, from: number, n: number, f: number): number {
  let re = 0; let im = 0; const w = (2 * Math.PI * f) / SR;
  for (let i = 0; i < n; i++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); const v = (x[from + i] ?? 0) * h; re += v * Math.cos(w * i); im -= v * Math.sin(w * i); }
  return Math.hypot(re, im);
}
/** Spectral centroid (Hz) of x[from, from+n). */
export function centroid(x: ArrayLike<number>, from: number, n: number, hi = 12000): number {
  let s = 0; let w = 0;
  for (let f = 40; f < hi; f += 40) { const m = mag(x, from, n, f); s += m * f; w += m; }
  return s / Math.max(1e-30, w);
}
/** Frequency of the strongest component between lo and hi Hz in x[from, from+n). */
export function strongest(x: ArrayLike<number>, from: number, n: number, lo: number, hi: number, step = 0.5): number {
  let best = lo; let bm = -1;
  for (let f = lo; f <= hi; f += step) { const m = mag(x, from, n, f); if (m > bm) { bm = m; best = f; } }
  return best;
}
/** Index of the first sample whose |x| exceeds `th` after `from`. */
export function onset(x: ArrayLike<number>, from: number, th: number): number { for (let i = from; i < x.length; i++) if (Math.abs(x[i]!) > th) return i; return -1; }
/** Index of the largest |x| in [from, to). */
export function argmax(x: ArrayLike<number>, from: number, to: number): number { let m = -1; let k = from; for (let i = from; i < Math.min(to, x.length); i++) if (Math.abs(x[i]!) > m) { m = Math.abs(x[i]!); k = i; } return k; }
