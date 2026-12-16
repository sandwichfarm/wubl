import type { DeviceEvent, ReportEntry } from '@wubl/device';
import { DeviceSession } from '@wubl/device/verify';
import { definition, live } from '../src/device.ts';

export const SR = 48000;
export const at = (s: number): number => Math.round(s * SR);
export const on = (t: number, note: number, vel = 0.7): DeviceEvent => ({ t: at(t), kind: 'on', note, vel });
export const off = (t: number, note: number): DeviceEvent => ({ t: at(t), kind: 'off', note });
export const fx = (t: number, note: number, id: string, value: number): DeviceEvent => ({ t: at(t), kind: 'fx', note, id, value });
export const param = (t: number, id: string, value: number): DeviceEvent => ({ t: at(t), kind: 'param', id, value });
export const dB = (x: number): number => 20 * Math.log10(Math.max(1e-12, x));

export interface Take {
  readonly mono: Float64Array;
  readonly L: Float64Array;
  readonly R: Float64Array;
  readonly reports: ReportEntry[];
  /** The bow of player 0 at the end of every block: direction (+1 down, −1 up) and position (0 frog … 1 tip). */
  readonly dir: Float64Array;
  readonly pos: Float64Array;
}

/** Render `seconds` of the events (512-frame blocks), collecting performance reports and the bow state. */
export function play(events: DeviceEvent[], seconds: number, params: Record<string, number> = {}): Take {
  const s = new DeviceSession(definition, { params });
  const blocks = Math.ceil((seconds * SR) / 512);
  const L = new Float64Array(blocks * 512); const R = new Float64Array(blocks * 512); const mono = new Float64Array(blocks * 512);
  const dir = new Float64Array(blocks); const pos = new Float64Array(blocks);
  for (let b = 0; b < blocks; b++) {
    const pcm = s.block(512, events.filter((e) => e.t >= b * 512 && e.t < (b + 1) * 512));
    for (let i = 0; i < 512; i++) { L[b * 512 + i] = pcm[i * 2]!; R[b * 512 + i] = pcm[i * 2 + 1]!; mono[b * 512 + i] = (pcm[i * 2]! + pcm[i * 2 + 1]!) / 2; }
    dir[b] = live.bowing[0] ? live.dir[0]! : 0; pos[b] = live.pos[0]!;
  }
  const reports: ReportEntry[] = [];
  for (const m of s.replies) if (m.type === 'report') reports.push(...m.entries);
  return { mono, L, R, reports, dir, pos };
}

export function rms(x: ArrayLike<number>, from: number, to: number): number { let s = 0; for (let i = from; i < to; i++) s += x[i]! * x[i]!; return Math.sqrt(s / Math.max(1, to - from)); }

/** Magnitude of the Hann-windowed DFT of x[from, from+n) at f Hz. */
export function mag(x: ArrayLike<number>, from: number, n: number, f: number): number {
  let re = 0; let im = 0; const w = (2 * Math.PI * f) / SR;
  for (let i = 0; i < n; i++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); const v = x[from + i]! * h; re += v * Math.cos(w * i); im -= v * Math.sin(w * i); }
  return Math.hypot(re, im);
}

/** Fundamental near `guess` (±tol relative) in x[from, from+n): the strongest DFT bin, refined. */
export function pitch(x: ArrayLike<number>, from: number, n: number, guess: number, tol = 0.08): number {
  let best = guess; let bm = -1;
  for (let k = -60; k <= 60; k++) { const g = guess * (1 + (tol * k) / 60); const m = mag(x, from, n, g); if (m > bm) { bm = m; best = g; } }
  let lo = best * (1 - tol / 60); let hi = best * (1 + tol / 60);
  for (let i = 0; i < 24; i++) { const a = lo + (hi - lo) / 3; const b = hi - (hi - lo) / 3; if (mag(x, from, n, a) > mag(x, from, n, b)) hi = b; else lo = a; }
  return (lo + hi) / 2;
}
export const cents = (f: number, ref: number): number => 1200 * Math.log2(f / ref);
export const hz = (note: number): number => 440 * Math.pow(2, (note - 69) / 12);

/** Energy at the first `n` harmonics of f0 (measured near `guess`) against the energy between them (dB). */
export function harmonicity(x: ArrayLike<number>, from: number, len: number, guess: number, n = 10): number {
  const f0 = pitch(x, from, len, guess, 0.03);
  let h = 0; let b = 0;
  for (let k = 1; k <= n; k++) { h += mag(x, from, len, k * f0) ** 2; b += mag(x, from, len, (k + 0.5) * f0) ** 2; }
  return 10 * Math.log10(h / Math.max(1e-30, b));
}

/** Spectral centroid (Hz) from the harmonics of f0 (measured near `guess`) up to 8 kHz. */
export function centroid(x: ArrayLike<number>, from: number, len: number, guess: number): number {
  const f0 = pitch(x, from, len, guess, 0.03);
  let s = 0; let w = 0;
  for (let k = 1; k * f0 < 8000; k++) { const m = mag(x, from, len, k * f0) ** 2; s += m * k * f0; w += m; }
  return s / Math.max(1e-30, w);
}

/** RMS envelope in `win`-second frames. */
export function envelope(x: ArrayLike<number>, win = 0.01): Float64Array {
  const n = at(win); const out = new Float64Array(Math.floor(x.length / n));
  for (let i = 0; i < out.length; i++) out[i] = rms(x, i * n, (i + 1) * n);
  return out;
}

/** Levels of harmonics 1…n of the fundamental measured near `guess`, in dB relative to the first. */
export function harmonics(x: ArrayLike<number>, from: number, len: number, guess: number, n = 8): number[] {
  const f0 = pitch(x, from, len, guess, 0.03);
  const h1 = mag(x, from, len, f0);
  return Array.from({ length: n }, (_, i) => dB(mag(x, from, len, (i + 1) * f0) / h1));
}

/** Fundamental by autocorrelation over x[from, from+len), searching lo…hi Hz (short windows, for glides). */
export function acPitch(x: ArrayLike<number>, from: number, len: number, lo: number, hi: number): number {
  let best = 0; let bl = 0;
  const L0 = Math.floor(SR / hi); const L1 = Math.ceil(SR / lo);
  const r = new Float64Array(L1 + 2);
  for (let L = L0 - 1; L <= L1 + 1; L++) {
    let s = 0; let e1 = 0; let e2 = 0;
    for (let i = 0; i < len; i++) { const a = x[from + i]!; const b = x[from + i + L]!; s += a * b; e1 += a * a; e2 += b * b; }
    r[L] = s / Math.sqrt(e1 * e2 + 1e-30);
  }
  for (let L = L0; L <= L1; L++) if (r[L]! > best && r[L]! >= r[L - 1]! && r[L]! >= r[L + 1]!) { best = r[L]!; bl = L; }
  if (!bl) return 0;
  const a = r[bl - 1]!; const b = r[bl]!; const c = r[bl + 1]!;
  const d = (a - c) / (2 * (a - 2 * b + c) || 1);
  return SR / (bl + d);
}
