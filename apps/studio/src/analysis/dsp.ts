// Signal-processing helpers for the analysis library: FFT, windows, biquads,
// K-weighting and averaged power spectra. Pure TypeScript, no DOM.

export { toMono } from '@wubl/engine';

/** Floor for dB values that would otherwise be −Infinity. */
export const DB_FLOOR = -120;

/** Power ratio to dB, floored so the result is always a finite number. */
export function powDb(p: number): number {
  return p > 0 ? Math.max(DB_FLOOR, 10 * Math.log10(p)) : DB_FLOOR;
}

/** Round to `step` (0.1, 0.01…) without producing −0. */
export function round(x: number, step = 0.1): number {
  const r = Math.round(x / step) * step;
  const d = step < 1 ? Math.round(-Math.log10(step)) : 0;
  const v = Number(r.toFixed(d));
  return v === 0 ? 0 : v;
}

interface Plan { readonly rev: Uint32Array; readonly cos: Float64Array; readonly sin: Float64Array }
const plans = new Map<number, Plan>();

function plan(n: number): Plan {
  let p = plans.get(n);
  if (p) return p;
  const bits = Math.round(Math.log2(n));
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0, v = i; b < bits; b++, v >>= 1) r = (r << 1) | (v & 1);
    rev[i] = r;
  }
  const cos = new Float64Array(n >> 1);
  const sin = new Float64Array(n >> 1);
  for (let i = 0; i < n >> 1; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = -Math.sin((2 * Math.PI * i) / n);
  }
  p = { rev, cos, sin };
  plans.set(n, p);
  return p;
}

/** In-place radix-2 FFT (forward, unscaled). Length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n < 2) return;
  if ((n & (n - 1)) !== 0) throw new Error(`fft length ${n} is not a power of two`);
  const { rev, cos, sin } = plan(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i]!;
    if (j > i) {
      const tr = re[i]!; re[i] = re[j]!; re[j] = tr;
      const ti = im[i]!; im[i] = im[j]!; im[j] = ti;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let s = 0; s < n; s += size) {
      for (let k = 0, t = 0; k < half; k++, t += step) {
        const wr = cos[t]!, wi = sin[t]!;
        const a = s + k, b = a + half;
        const xr = re[b]! * wr - im[b]! * wi;
        const xi = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - xr; im[b] = im[a]! - xi;
        re[a] = re[a]! + xr; im[a] = im[a]! + xi;
      }
    }
  }
}

const hanns = new Map<number, Float64Array>();

/** Periodic Hann window of length n (cached; do not mutate). */
export function hann(n: number): Float64Array {
  let w = hanns.get(n);
  if (w) return w;
  w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  hanns.set(n, w);
  return w;
}

/** Normalised biquad coefficients (a0 = 1). */
export interface Biquad { readonly b0: number; readonly b1: number; readonly b2: number; readonly a1: number; readonly a2: number }

/**
 * The two BS.1770 K-weighting stages (high shelf, then high-pass) for any sample
 * rate, derived from the analog prototype as libebur128 does. At 48 kHz they
 * match the coefficients printed in the standard.
 */
export function kWeighting(sr: number): readonly [Biquad, Biquad] {
  let f0 = 1681.974450955533, q = 0.7071752369554196;
  let k = Math.tan((Math.PI * f0) / sr);
  const vh = Math.pow(10, 3.999843853973347 / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  let a0 = 1 + k / q + k * k;
  const shelf: Biquad = {
    b0: (vh + (vb * k) / q + k * k) / a0, b1: (2 * (k * k - vh)) / a0, b2: (vh - (vb * k) / q + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0,
  };
  f0 = 38.13547087602444; q = 0.5003270373238773;
  k = Math.tan((Math.PI * f0) / sr);
  a0 = 1 + k / q + k * k;
  const hpf: Biquad = { b0: 1, b1: -2, b2: 1, a1: (2 * (k * k - 1)) / a0, a2: (1 - k / q + k * k) / a0 };
  return [shelf, hpf];
}

/** Run a biquad over a signal in place (direct form I). */
export function biquad(x: Float64Array, c: Biquad): Float64Array {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const { b0, b1, b2, a1, a2 } = c;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i]!;
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    x[i] = y0;
  }
  return x;
}

/** Magnitude response of a biquad at `hz`, in dB. */
export function biquadDb(c: Biquad, hz: number, sr: number): number {
  const w = (2 * Math.PI * hz) / sr;
  const cr = (b0: number, b1: number, b2: number): [number, number] =>
    [b0 + b1 * Math.cos(w) + b2 * Math.cos(2 * w), -b1 * Math.sin(w) - b2 * Math.sin(2 * w)];
  const [nr, ni] = cr(c.b0, c.b1, c.b2);
  const [dr, di] = cr(1, c.a1, c.a2);
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}

/** One channel of interleaved stereo as float64. */
export function channel(pcm: Float32Array, ch: 0 | 1): Float64Array {
  const out = new Float64Array(pcm.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = pcm[i * 2 + ch]!;
  return out;
}

/**
 * Averaged one-sided power spectrum of `x[start, end)`, Hann-windowed with 50%
 * overlap. Scaled so the bins sum to the signal's mean square (a sine of
 * amplitude A contributes A²/2), whatever the FFT size or zero padding.
 */
export function powerSpectrum(x: ArrayLike<number>, start: number, end: number, n = 4096): Float64Array {
  const out = new Float64Array((n >> 1) + 1);
  const len = Math.max(0, Math.min(end, x.length) - Math.max(0, start));
  if (len < 2) return out;
  start = Math.max(0, start);
  const wl = Math.min(len, n);
  const w = hann(wl);
  let w2 = 0;
  for (let i = 0; i < wl; i++) w2 += w[i]! * w[i]!;
  const starts: number[] = [];
  const hop = wl >> 1 || 1;
  for (let s = 0; s + wl <= len; s += hop) starts.push(s);
  if (starts.at(-1)! + wl < len) starts.push(len - wl);
  const re = new Float64Array(n), im = new Float64Array(n);
  for (const s of starts) {
    re.fill(0); im.fill(0);
    for (let i = 0; i < wl; i++) re[i] = x[start + s + i]! * w[i]!;
    fft(re, im);
    for (let k = 0; k <= n >> 1; k++) out[k] = out[k]! + re[k]! * re[k]! + im[k]! * im[k]!;
  }
  const g = 1 / (starts.length * n * w2);
  for (let k = 0; k <= n >> 1; k++) out[k] = out[k]! * g * (k === 0 || k === n >> 1 ? 1 : 2);
  return out;
}
