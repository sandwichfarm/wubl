// Measurements the module workbench makes on rendered PCM: spectra, harmonics and aliases, clicks, transfer
// functions, DC and decay. Pure TypeScript over Float32Array/Float64Array, no DOM, so vitest runs it in Node.

import { fft } from '../analysis/dsp.ts';

export const dbOf = (x: number): number => (x > 0 ? 20 * Math.log10(x) : -200);
export const r1 = (x: number): number => Math.round(x * 10) / 10;
export const r2 = (x: number): number => Math.round(x * 100) / 100;
export const r3 = (x: number): number => Math.round(x * 1000) / 1000;

/** Left + right over two, as float64. */
export function mono(pcm: Float32Array, from = 0, to = pcm.length >> 1): Float64Array {
  const a = Math.max(0, from), b = Math.min(pcm.length >> 1, to);
  const out = new Float64Array(Math.max(0, b - a));
  for (let i = 0; i < out.length; i++) out[i] = (pcm[(a + i) * 2]! + pcm[(a + i) * 2 + 1]!) * 0.5;
  return out;
}

export function peakOf(pcm: ArrayLike<number>, from = 0, to = pcm.length): number {
  let p = 0;
  for (let i = Math.max(0, from); i < Math.min(to, pcm.length); i++) { const v = Math.abs(pcm[i]!); if (v > p) p = v; }
  return p;
}

export function rmsOf(x: ArrayLike<number>, from = 0, to = x.length): number {
  let s = 0, n = 0;
  for (let i = Math.max(0, from); i < Math.min(to, x.length); i++) { s += x[i]! * x[i]!; n++; }
  return n ? Math.sqrt(s / n) : 0;
}

/** Index of the first NaN or ±Infinity, or −1. */
export function firstNonFinite(x: ArrayLike<number>): number {
  for (let i = 0; i < x.length; i++) if (!Number.isFinite(x[i]!)) return i;
  return -1;
}

/** Mean of each channel of interleaved stereo over frames [from, to). */
export function dcOf(pcm: Float32Array, from: number, to: number): [number, number] {
  let l = 0, r = 0, n = 0;
  for (let i = Math.max(0, from); i < Math.min(to, pcm.length >> 1); i++) { l += pcm[i * 2]!; r += pcm[i * 2 + 1]!; n++; }
  return n ? [l / n, r / n] : [0, 0];
}

/** Last frame (exclusive) that is not exactly zero in either channel, so `pcm` is all zeros from it on. */
export function lastSound(pcm: Float32Array): number {
  for (let i = (pcm.length >> 1) - 1; i >= 0; i--) if (pcm[i * 2] !== 0 || pcm[i * 2 + 1] !== 0) return i + 1;
  return 0;
}

// ---------------------------------------------------------------- spectra

const windows = new Map<number, { w: Float64Array; sum: number }>();
/** 4-term Blackman–Harris (sidelobes at −92 dB), with its sum for amplitude scaling. */
export function blackmanHarris(n: number): { w: Float64Array; sum: number } {
  let c = windows.get(n);
  if (c) return c;
  const w = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    w[i] = 0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
    sum += w[i]!;
  }
  c = { w, sum };
  windows.set(n, c);
  return c;
}

/** Peak amplitude per bin (a sine of amplitude A on a bin centre reads A) of x[start, start + n), Blackman–Harris windowed. */
export function amplitudeSpectrum(x: Float64Array, start: number, n: number): Float64Array {
  const { w, sum } = blackmanHarris(n);
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) { const j = start + i; re[i] = j >= 0 && j < x.length ? x[j]! * w[i]! : 0; }
  fft(re, im);
  const out = new Float64Array((n >> 1) + 1);
  for (let k = 0; k < out.length; k++) out[k] = (2 * Math.hypot(re[k]!, im[k]!)) / sum;
  return out;
}

/** Frequency of the bin nearest `hz` when it sits exactly on a bin of an n-point FFT. */
export const onBin = (hz: number, sr: number, n: number): number => (Math.round((hz * n) / sr) * sr) / n;

/** Where k·f lands after folding about Nyquist. */
export function fold(f: number, sr: number): number {
  const m = f % sr;
  return m > sr / 2 ? sr - m : m;
}

/** Strongest bin of `spec` in [lo, hi] Hz, refined by parabolic interpolation on dB. */
export function peakNear(spec: Float64Array, sr: number, n: number, lo: number, hi: number): { hz: number; amp: number } | null {
  const k0 = Math.max(1, Math.floor((lo * n) / sr)), k1 = Math.min(spec.length - 2, Math.ceil((hi * n) / sr));
  let best = -1;
  for (let k = k0; k <= k1; k++) if (best < 0 || spec[k]! > spec[best]!) best = k;
  if (best < 0 || spec[best]! <= 0) return null;
  const a = dbOf(spec[best - 1]!), b = dbOf(spec[best]!), c = dbOf(spec[best + 1]!);
  const den = a - 2 * b + c;
  const d = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
  return { hz: ((best + d) * sr) / n, amp: spec[best]! };
}

/** Sum of squared amplitudes over bins within `halfHz` of `hz` (a component's power, window main lobe included). */
function bandPower(spec: Float64Array, sr: number, n: number, hz: number, halfHz: number): number {
  const k0 = Math.max(1, Math.floor(((hz - halfHz) * n) / sr)), k1 = Math.min(spec.length - 1, Math.ceil(((hz + halfHz) * n) / sr));
  let p = 0;
  for (let k = k0; k <= k1; k++) p += spec[k]! * spec[k]!;
  return p;
}

export interface Harmonics {
  /** The fundamental found in the output, Hz. */
  readonly f0: number;
  /** Level of harmonics 1..8 relative to the fundamental, dB (null above Nyquist). */
  readonly levels: (number | null)[];
  /** Total harmonic distortion (harmonics 2.. against the fundamental), %. */
  readonly thdPct: number;
  /** Power that is neither the fundamental, a harmonic below Nyquist, nor DC, against all power, dB. */
  readonly inharmonicDb: number;
  /** The strongest component that is not a harmonic: Hz and level relative to the fundamental. */
  readonly worst: { readonly hz: number; readonly db: number } | null;
  /** Spectral centroid, Hz. */
  readonly centroid: number;
}

/**
 * Harmonic analysis of one windowed frame. Bins within ±max(5 bins, `tolCents`) of a harmonic of f0 count as
 * harmonic (detuned unisons stay harmonic); everything else above 20 Hz is inharmonic: aliasing, noise,
 * intermodulation or an inharmonic design.
 */
export function harmonics(spec: Float64Array, sr: number, n: number, f0: number, tolCents = 30): Harmonics {
  const bin = sr / n, nyq = sr / 2;
  const tol = (hz: number) => Math.max(5 * bin, hz * (2 ** (tolCents / 1200) - 1));
  const harmonic = new Uint8Array(spec.length);
  for (let h = 1; h * f0 < nyq; h++) {
    const hz = h * f0, t = tol(hz);
    for (let k = Math.max(0, Math.floor((hz - t) / bin)); k <= Math.min(spec.length - 1, Math.ceil((hz + t) / bin)); k++) harmonic[k] = 1;
  }
  const lowest = Math.ceil(20 / bin) + 4;
  let total = 0, inh = 0, centroidNum = 0;
  let worst: { k: number; a: number } | null = null;
  for (let k = lowest; k < spec.length; k++) {
    const p = spec[k]! * spec[k]!;
    total += p; centroidNum += p * k * bin;
    if (!harmonic[k]) { inh += p; if (!worst || spec[k]! > worst.a) worst = { k, a: spec[k]! }; }
  }
  const fund = Math.sqrt(bandPower(spec, sr, n, f0, tol(f0)));
  const levels: (number | null)[] = [];
  let hp = 0;
  for (let h = 1; h <= 8; h++) {
    if (h * f0 >= nyq) { levels.push(null); continue; }
    const a = Math.sqrt(bandPower(spec, sr, n, h * f0, tol(h * f0)));
    levels.push(r1(dbOf(a) - dbOf(fund)));
  }
  for (let h = 2; h * f0 < nyq; h++) hp += bandPower(spec, sr, n, h * f0, tol(h * f0));
  return {
    f0,
    levels,
    thdPct: fund > 0 ? r2((100 * Math.sqrt(hp)) / fund) : 0,
    inharmonicDb: total > 0 ? r1(10 * Math.log10(Math.max(inh, 1e-30) / total)) : -200,
    worst: worst && fund > 0 ? { hz: Math.round(worst.k * bin), db: r1(dbOf(worst.a) - dbOf(fund)) } : null,
    centroid: total > 0 ? Math.round(centroidNum / total) : 0,
  };
}

/**
 * Aliasing of a sine of `f` Hz pushed through a nonlinearity: the level of the strongest component at a place a
 * harmonic k·f (k ≤ kmax) above Nyquist folds back to, relative to the fundamental (or to `ref`). Components near f or any
 * in-band harmonic are skipped (modulation sidebands of a chorus sit there, not aliases).
 */
export function foldedAliases(spec: Float64Array, sr: number, n: number, f: number, kmax = 48, ref?: number): { db: number; hz: number } {
  const bin = sr / n, nyq = sr / 2;
  // Relative to `ref` (the input tone's amplitude) when given: a filter after the shaper may remove the tone itself.
  const fund = ref ?? Math.sqrt(bandPower(spec, sr, n, f, 3 * bin));
  if (!(fund > 0)) return { db: -200, hz: 0 };
  let best = { db: -200, hz: 0 };
  for (let k = 2; k <= kmax; k++) {
    if (k * f <= nyq) continue;
    const a = fold(k * f, sr);
    if (a < 30) continue;
    let near = false;
    for (let h = 1; h * f < nyq; h++) if (Math.abs(a - h * f) < Math.max(8 * bin, 0.01 * h * f)) { near = true; break; }
    if (near) continue;
    const db = 10 * Math.log10(Math.max(bandPower(spec, sr, n, a, 3 * bin), 1e-30)) - dbOf(fund);
    if (db > best.db) best = { db: r1(db), hz: Math.round(a) };
  }
  return best;
}

// ---------------------------------------------------------------- clicks

export interface Mark { readonly at: number; readonly label: string }
export interface Click { readonly at: number; readonly label: string; readonly jump: number; readonly ratio: number }

/** |x[n] − 2x[n−1] + x[n−2]|: what a step or kink looks like, small for smooth audio. */
export function curvature(x: Float64Array): Float64Array {
  const e = new Float64Array(x.length);
  for (let i = 2; i < x.length; i++) e[i] = Math.abs(x[i]! - 2 * x[i - 1]! + x[i - 2]!);
  return e;
}

/** The q-quantile (0..1) of x[i] over the frames `keep` allows. */
export function quantile(x: Float64Array, q: number, keep: (i: number) => boolean = () => true): number {
  const v: number[] = [];
  for (let i = 0; i < x.length; i++) if (keep(i)) v.push(x[i]!);
  if (!v.length) return 0;
  v.sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.floor(q * v.length))]!;
}

/**
 * Clicks at events: the largest curvature in [at − 4, at + 192) compared with what the same signal does in
 * steady state (its 99.9th percentile away from every event). A saw's own edges set the steady level, so only a
 * jump that is larger than anything the sound does by itself counts.
 */
export function clicksAt(x: Float64Array, marks: readonly Mark[], opts: { ratio?: number; floor?: number; guard?: number } = {}): { clicks: Click[]; steady: number } {
  const ratio = opts.ratio ?? 4, floor = opts.floor ?? 0.02, guard = opts.guard ?? 1200;
  const e = curvature(x);
  const near = new Uint8Array(x.length);
  for (const m of marks) for (let i = Math.max(0, m.at - guard); i < Math.min(x.length, m.at + guard); i++) near[i] = 1;
  // Steady state: only where something sounds, so a release tail into silence does not lower the bar.
  const loud = rmsOf(x) * 0.05;
  const steady = quantile(e, 0.999, (i) => !near[i] && Math.abs(x[i]!) > loud);
  const clicks: Click[] = [];
  for (const m of marks) {
    let j = 0;
    for (let i = Math.max(2, m.at - 4); i < Math.min(x.length, m.at + 192); i++) if (e[i]! > j) j = e[i]!;
    const r = steady > 0 ? j / steady : j > 0 ? Infinity : 0;
    if (j > floor && r > ratio) clicks.push({ at: m.at, label: m.label, jump: r3(j), ratio: r1(Math.min(r, 999)) });
  }
  return { clicks, steady };
}

/**
 * Level steps: how much of a level change at `at` has already happened 1.5 windows later. A gain or cutoff applied
 * without smoothing, or a voice cut without a release, changes the level instantly (fraction near 1); a smoothed
 * one takes tens of ms (well under 0.8). Levels are short-window RMS in dB; `win` should span a period or more.
 */
export function levelStep(x: Float64Array, at: number, win: number, settle: number): { db: number; fraction: number } | null {
  const lvl = (c: number) => dbOf(rmsOf(x, c - (win >> 1), c + (win >> 1)));
  const before = lvl(at - win);
  let after = lvl(at + settle);
  if (before < -80 && after < -80) return null;
  after = Math.max(after, before - 60);
  const change = after - before;
  if (Math.abs(change) < 3) return { db: change, fraction: 0 };
  const mid = Math.max(lvl(at + Math.round(1.5 * win)), before - 60);
  return { db: change, fraction: (mid - before) / change };
}

// ---------------------------------------------------------------- transfer functions

/** Log-spaced frequencies from lo to hi. */
export const logHz = (count: number, lo = 20, hi = 20000): number[] => Array.from({ length: count }, (_, i) => lo * (hi / lo) ** (i / (count - 1)));

export interface Response {
  readonly hz: readonly number[];
  readonly db: readonly number[];
  /** Magnitude-squared coherence 0..1 per point: near 1 for a linear, time-invariant path. */
  readonly coherence: readonly number[];
}

/**
 * Transfer function from `x` to `y` (mono, same length) by Welch-averaged H1 = Sxy / Sxx, read at log-spaced
 * points and smoothed over ±1/6 octave.
 */
export function transfer(x: Float64Array, y: Float64Array, sr: number, points = 40, n = 4096): Response {
  const half = (n >> 1) + 1;
  const sxx = new Float64Array(half), syy = new Float64Array(half), cr = new Float64Array(half), ci = new Float64Array(half);
  const { w } = blackmanHarris(n);
  const xr = new Float64Array(n), xi = new Float64Array(n), yr = new Float64Array(n), yi = new Float64Array(n);
  for (let s = 0; s + n <= x.length; s += n >> 1) {
    for (let i = 0; i < n; i++) { xr[i] = x[s + i]! * w[i]!; xi[i] = 0; yr[i] = y[s + i]! * w[i]!; yi[i] = 0; }
    fft(xr, xi); fft(yr, yi);
    for (let k = 0; k < half; k++) {
      sxx[k] = sxx[k]! + xr[k]! * xr[k]! + xi[k]! * xi[k]!;
      syy[k] = syy[k]! + yr[k]! * yr[k]! + yi[k]! * yi[k]!;
      // conj(X)·Y
      cr[k] = cr[k]! + xr[k]! * yr[k]! + xi[k]! * yi[k]!;
      ci[k] = ci[k]! + xr[k]! * yi[k]! - xi[k]! * yr[k]!;
    }
  }
  const hz = logHz(points, 20, Math.min(20000, sr * 0.45));
  const bin = sr / n;
  const db: number[] = [], coherence: number[] = [];
  for (const f of hz) {
    const k0 = Math.max(1, Math.floor((f * 2 ** (-1 / 6)) / bin)), k1 = Math.max(k0, Math.min(half - 1, Math.ceil((f * 2 ** (1 / 6)) / bin)));
    let a = 0, b = 0, c = 0, d = 0;
    for (let k = k0; k <= k1; k++) { a += sxx[k]!; b += syy[k]!; c += cr[k]!; d += ci[k]!; }
    const h = a > 0 ? Math.hypot(c, d) / a : 0;
    db.push(r1(Math.max(-120, dbOf(h))));
    coherence.push(a > 0 && b > 0 ? r2(Math.min(1, (c * c + d * d) / (a * b))) : 0);
  }
  return { hz: hz.map((f) => Math.round(f)), db, coherence };
}

/** Lag (frames, 0..maxLag) at which `y` best matches `x`, by cross-correlation of their first `len` frames. */
export function latencyOf(x: Float64Array, y: Float64Array, maxLag: number, len = Math.min(x.length, 16384)): number {
  let best = 0, bestV = -Infinity;
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < y.length && i < len; i++) s += x[i]! * y[i + lag]!;
    if (s > bestV) { bestV = s; best = lag; }
  }
  return best;
}

/**
 * How long `x` keeps sounding after `from`: frames until the last 10 ms window whose RMS is within 60 dB of the
 * loudest window after `from` (echoes and gaps included). Null when it is still that loud at the end.
 */
export function decayFrames(x: Float64Array, from: number, sr: number): number | null {
  const win = Math.max(1, Math.round(sr * 0.01));
  const lv: number[] = [];
  for (let i = from; i + win <= x.length; i += win) lv.push(rmsOf(x, i, i + win));
  const top = Math.max(0, ...lv);
  if (top <= 0) return 0;
  let last = -1;
  for (let k = 0; k < lv.length; k++) if (lv[k]! > top * 1e-3) last = k;
  return last >= lv.length - 1 ? null : (last + 1) * win;
}
