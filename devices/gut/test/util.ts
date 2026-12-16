import type { DeviceDefinition, DeviceEvent } from '@wubl/device';
import { DeviceSession } from '@wubl/device/verify';
import type { ReportEntry } from '@wubl/device';
import { definition } from '../src/device.ts';

export const SR = 48000;
export const at = (s: number): number => Math.round(s * SR);
export const on = (t: number, note: number, vel: number): DeviceEvent => ({ t: at(t), kind: 'on', note, vel });
export const off = (t: number, note: number): DeviceEvent => ({ t: at(t), kind: 'off', note });
export const fx = (t: number, note: number, id: string, value: number): DeviceEvent => ({ t: at(t), kind: 'fx', note, id, value });
export const param = (t: number, id: string, value: number): DeviceEvent => ({ t: at(t), kind: 'param', id, value });

/** GUT with some defaults changed (how a test sets a patch). */
export const withDefaults = (set: Record<string, number>): DeviceDefinition =>
  ({ ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });

/** Report entries (protocol 0.5 `report` messages, inferred included) from the last `play`. */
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
  lastReport = s.replies.flatMap((m) => (m.type === 'report' ? [...m.entries] : []));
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
/** Strongest frequency within ±tol (relative) of f. */
export function peakHz(x: ArrayLike<number>, from: number, n: number, f: number, tol: number): number {
  let best = f; let bm = -1;
  for (let k = -40; k <= 40; k++) { const g = f * (1 + (tol * k) / 40); const m = mag(x, from, n, g); if (m > bm) { bm = m; best = g; } }
  let lo = best * (1 - tol / 40); let hi = best * (1 + tol / 40);
  for (let i = 0; i < 30; i++) { const a = lo + (hi - lo) / 3; const b = hi - (hi - lo) / 3; if (mag(x, from, n, a) > mag(x, from, n, b)) hi = b; else lo = a; }
  return (lo + hi) / 2;
}
/** Level (dB) of harmonic k of f (the strongest bin within ±1.5%). */
export function harmonic(x: ArrayLike<number>, from: number, n: number, f: number, k: number): number {
  let m = 0; for (let j = -6; j <= 6; j++) m = Math.max(m, mag(x, from, n, k * f * (1 + j * 0.0025)));
  return dB(m);
}
/** Energy in [lo, hi) Hz by a band-limited DFT sum (step 5 Hz). */
export function band(x: ArrayLike<number>, from: number, n: number, lo: number, hi: number): number {
  let e = 0; for (let f = lo; f < hi; f += 5) { const m = mag(x, from, n, f); e += m * m; }
  return e;
}
