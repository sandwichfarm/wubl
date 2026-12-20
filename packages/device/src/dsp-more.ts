/**
 * More DSP building blocks for devices and for modules written at runtime (they reach these as `wubl.Biquad`,
 * `wubl.Fft`…). Everything here allocates in its constructor (or `set`/`load`) and never while rendering.
 */
import { clamp, Noise } from './dsp.ts';

export const dbToGain = (db: number): number => Math.pow(10, db / 20);
export const gainToDb = (g: number): number => (g > 1e-12 ? 20 * Math.log10(g) : -240);

// ---------------------------------------------------------------- filters

export type BiquadType = 'lowpass' | 'highpass' | 'bandpass' | 'notch' | 'peak' | 'lowshelf' | 'highshelf' | 'allpass';
export const BIQUAD_TYPES: readonly BiquadType[] = ['lowpass', 'highpass', 'bandpass', 'notch', 'peak', 'lowshelf', 'highshelf', 'allpass'];

/**
 * RBJ cookbook biquad in transposed direct form II. `q` is the filter Q (0.707 = Butterworth; for shelves it sets the
 * slope, 0.707 = no bump). `gainDb` is used by peak and shelves. `response(hz)` is the magnitude in dB, for drawing curves.
 */
export class Biquad {
  b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0;
  private z1 = 0; private z2 = 0;
  constructor(readonly sampleRate: number, type: BiquadType = 'peak', freq = 1000, q = Math.SQRT1_2, gainDb = 0) { this.set(type, freq, q, gainDb); }
  set(type: BiquadType, freq: number, q = Math.SQRT1_2, gainDb = 0): void {
    const sr = this.sampleRate;
    const w = (2 * Math.PI * clamp(freq, 1, sr * 0.49)) / sr;
    const cw = Math.cos(w), sw = Math.sin(w);
    const Q = Math.max(1e-3, q);
    const alpha = sw / (2 * Q);
    const A = Math.pow(10, gainDb / 40);
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    switch (type) {
      case 'lowpass': b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
      case 'highpass': b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
      case 'bandpass': b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
      case 'notch': b0 = 1; b1 = -2 * cw; b2 = 1; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
      case 'allpass': b0 = 1 - alpha; b1 = -2 * cw; b2 = 1 + alpha; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
      case 'peak': b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A; break;
      case 'lowshelf': {
        const s = 2 * Math.sqrt(A) * alpha;
        b0 = A * (A + 1 - (A - 1) * cw + s); b1 = 2 * A * (A - 1 - (A + 1) * cw); b2 = A * (A + 1 - (A - 1) * cw - s);
        a0 = A + 1 + (A - 1) * cw + s; a1 = -2 * (A - 1 + (A + 1) * cw); a2 = A + 1 + (A - 1) * cw - s; break;
      }
      case 'highshelf': {
        const s = 2 * Math.sqrt(A) * alpha;
        b0 = A * (A + 1 + (A - 1) * cw + s); b1 = -2 * A * (A - 1 + (A + 1) * cw); b2 = A * (A + 1 + (A - 1) * cw - s);
        a0 = A + 1 - (A - 1) * cw + s; a1 = 2 * (A - 1 - (A + 1) * cw); a2 = A + 1 - (A - 1) * cw - s; break;
      }
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
  }
  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
  /** Magnitude response at `hz`, in dB. */
  response(hz: number): number {
    const w = (2 * Math.PI * hz) / this.sampleRate;
    const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
    const nr = this.b0 + this.b1 * c1 + this.b2 * c2, ni = -(this.b1 * s1 + this.b2 * s2);
    const dr = 1 + this.a1 * c1 + this.a2 * c2, di = -(this.a1 * s1 + this.a2 * s2);
    return 10 * Math.log10((nr * nr + ni * ni) / Math.max(1e-30, dr * dr + di * di));
  }
  reset(): void { this.z1 = this.z2 = 0; }
}

/**
 * Four-pole transistor-ladder low-pass (24 dB/oct) with tanh stages and resonance up to self-oscillation (`res` 0..1).
 * Zero-delay-feedback (Zavalishin), one-pole stages; `drive` > 1 saturates the input.
 */
export class Ladder {
  private s = [0, 0, 0, 0];
  private g = 0; private G = 0; private k = 0;
  drive = 1;
  constructor(readonly sampleRate: number) { this.set(1000, 0); }
  set(cutoff: number, res: number): void {
    this.g = Math.tan((Math.PI * clamp(cutoff, 10, this.sampleRate * 0.45)) / this.sampleRate);
    this.G = this.g / (1 + this.g);
    this.k = 4 * clamp(res, 0, 1.05);
  }
  process(x: number): number {
    const G = this.G, s = this.s;
    // Linear prediction of the output, then the tanh-saturated feedback.
    const g4 = G * G * G * G;
    const S = (s[0]! * G * G * G + s[1]! * G * G + s[2]! * G + s[3]!) / (1 + this.g) * 1;
    const est = (g4 * x * this.drive + S) / (1 + this.k * g4);
    let u = Math.tanh(this.drive * x - this.k * est);
    for (let i = 0; i < 4; i++) {
      const v = (u - s[i]!) * G;
      const y = v + s[i]!;
      s[i] = y + v;
      u = i < 3 ? Math.tanh(y) : y;
    }
    // Compensate the passband loss that resonance causes.
    return u * (1 + this.k * 0.5);
  }
  reset(): void { this.s.fill(0); }
}

/** First-order all-pass: flat magnitude, phase −180° at `freq`. Chain them for phasers or band-split phase alignment. */
export class Allpass1 {
  private a = 0; private z = 0;
  constructor(readonly sampleRate: number, freq = 1000) { this.set(freq); }
  set(freq: number): void { const t = Math.tan((Math.PI * clamp(freq, 1, this.sampleRate * 0.49)) / this.sampleRate); this.a = (t - 1) / (t + 1); }
  process(x: number): number { const y = this.a * x + this.z; this.z = x - this.a * y; return y; }
  reset(): void { this.z = 0; }
}

/** Schroeder all-pass diffuser: a delay of `delay` samples with gain `g`. For reverbs and dispersion. */
export class AllpassDelay {
  private buf: Float32Array; private w = 0;
  constructor(public delay: number, public g = 0.5) { this.buf = new Float32Array(Math.max(1, Math.round(delay))); }
  process(x: number): number {
    const d = this.buf[this.w]!;
    const v = x + this.g * d;
    this.buf[this.w] = v;
    this.w = (this.w + 1) % this.buf.length;
    return d - this.g * v;
  }
  reset(): void { this.buf.fill(0); }
}

/** Linkwitz–Riley 4th-order crossover: `low + high` sums flat in magnitude. For multiband processing. */
export class Crossover {
  private l1: Biquad; private l2: Biquad; private h1: Biquad; private h2: Biquad;
  low = 0; high = 0;
  constructor(readonly sampleRate: number, freq = 200) { this.l1 = new Biquad(sampleRate); this.l2 = new Biquad(sampleRate); this.h1 = new Biquad(sampleRate); this.h2 = new Biquad(sampleRate); this.set(freq); }
  set(freq: number): void { for (const f of [this.l1, this.l2]) f.set('lowpass', freq); for (const f of [this.h1, this.h2]) f.set('highpass', freq); }
  process(x: number): void { this.low = this.l2.process(this.l1.process(x)); this.high = this.h2.process(this.h1.process(x)); }
  reset(): void { for (const f of [this.l1, this.l2, this.h1, this.h2]) f.reset(); }
}

// ---------------------------------------------------------------- dynamics

/** Peak or RMS envelope follower with separate attack and release (ms). `next(x)` returns the level (linear). */
export class EnvelopeFollower {
  value = 0;
  private att = 0; private rel = 0;
  constructor(readonly sampleRate: number, attackMs = 5, releaseMs = 100, public rms = false) { this.set(attackMs, releaseMs); }
  set(attackMs: number, releaseMs: number): void {
    const c = (ms: number) => (ms <= 0 ? 0 : Math.exp(-1 / ((ms / 1000) * this.sampleRate)));
    this.att = c(attackMs); this.rel = c(releaseMs);
  }
  next(x: number): number {
    const v = this.rms ? x * x : Math.abs(x);
    const cur = this.rms ? this.value * this.value : this.value;
    const a = v > cur ? this.att : this.rel;
    const n = v + (cur - v) * a;
    this.value = this.rms ? Math.sqrt(n) : n;
    return this.value;
  }
  reset(): void { this.value = 0; }
}

/** Static compressor curve with a soft knee: gain change in dB for an input level in dB. */
export function compressorGain(levelDb: number, thresholdDb: number, ratio: number, kneeDb = 6): number {
  const over = levelDb - thresholdDb, r = Math.max(1, ratio), slope = 1 / r - 1;
  if (kneeDb > 0 && Math.abs(over) <= kneeDb / 2) { const t = over + kneeDb / 2; return (slope * t * t) / (2 * kneeDb); }
  return over > 0 ? slope * over : 0;
}

// ---------------------------------------------------------------- oversampling

/** Windowed-sinc low-pass kernel (Blackman), `taps` odd, cutoff as a fraction of the sample rate. */
export function sincKernel(taps: number, cutoff: number): Float32Array {
  const n = taps | 1, m = (n - 1) / 2, h = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const x = i - m;
    const s = x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (n - 1));
    h[i] = s * w; sum += h[i]!;
  }
  for (let i = 0; i < n; i++) h[i]! /= sum;
  return h;
}

/**
 * Run a nonlinearity at 2× or 4× the rate: `process(x, fn)` upsamples x, applies `fn` to each oversampled value,
 * low-passes and decimates. `latency` is the delay it adds, in samples at the base rate: report it to the host by setting the device
 * definition's `latency` (`DeviceDefinition.latency`, sent in `hello`), so the shell aligns the rest of the mix.
 */
export class Oversampler {
  readonly latency: number;
  private readonly h: Float32Array;
  private readonly phases: Float32Array[];
  private readonly up: Float32Array;
  private readonly dn: Float32Array;
  private ui = 0; private di = 0;
  constructor(readonly factor: 2 | 4 = 2, taps = 31) {
    this.h = sincKernel(taps * factor - (factor - 1), 0.45 / factor);
    // On interpolation phase p, only taps p, p + factor, ... multiply real input.
    // Keep their original order and round samples at the same two Float32 writes.
    this.phases = Array.from({ length: factor }, (_, p) => this.h.filter((_, i) => i % factor === p));
    this.up = new Float32Array(this.phases[0]!.length * 2);
    this.dn = new Float32Array(this.h.length * 2);
    this.latency = ((this.h.length - 1) / factor) | 0;
  }
  private fir(h: Float32Array, buf: Float32Array, at: number): number {
    let y = 0;
    for (let i = 0; i < h.length; i++) y += h[i]! * buf[at + i]!;
    return y;
  }
  private store(v: number): void {
    const m = this.h.length;
    this.di = this.di === 0 ? m - 1 : this.di - 1;
    this.dn[this.di] = this.dn[this.di + m] = v;
  }
  private interpolate4(fn: (v: number) => number): void {
    const up = this.up;
    // The four interpolation phases use the same history. Accumulate in
    // filter order and apply the final tap only to phase zero.
    let a = 0, b = 0, c = 0, d = 0;
    const fa = this.phases[0]!, fb = this.phases[1]!, fc = this.phases[2]!, fd = this.phases[3]!;
    for (let i = 0; i < fb.length; i++) {
      const x = up[this.ui + i]!;
      a += x * fa[i]!;
      b += x * fb[i]!;
      c += x * fc[i]!;
      d += x * fd[i]!;
    }
    a += up[this.ui + fb.length]! * fa[fb.length]!;
    this.store(fn(a));
    this.store(fn(b));
    this.store(fn(c));
    this.store(fn(d));
  }
  process(x: number, fn: (v: number) => number): number {
    // Mirrored histories keep every convolution contiguous across wraparound.
    const n = this.phases[0]!.length, m = this.h.length;
    this.ui = this.ui === 0 ? n - 1 : this.ui - 1;
    this.up[this.ui] = this.up[this.ui + n] = x * this.factor;
    if (this.factor === 4 && m % 4 === 1) this.interpolate4(fn);
    else for (let p = 0; p < this.factor; p++) {
      this.store(fn(this.fir(this.phases[p]!, this.up, this.ui)));
    }
    return this.fir(this.h, this.dn, this.di);
  }
  reset(): void { this.up.fill(0); this.dn.fill(0); }
}

// ---------------------------------------------------------------- spectral

/** In-place radix-2 complex FFT of size `n` (a power of two). `inverse` scales by 1/n. */
export class Fft {
  private readonly cos: Float32Array; private readonly sin: Float32Array; private readonly rev: Uint32Array;
  constructor(readonly n: number) {
    if (n < 2 || (n & (n - 1)) !== 0) throw new Error(`Fft size must be a power of two, got ${n}`);
    this.cos = new Float32Array(n / 2); this.sin = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / n); this.sin[i] = Math.sin((2 * Math.PI * i) / n); }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); this.rev[i] = r; }
  }
  transform(re: Float32Array | Float64Array, im: Float32Array | Float64Array, inverse = false): void {
    const n = this.n;
    for (let i = 0; i < n; i++) { const j = this.rev[i]!; if (j > i) { let t = re[i]!; re[i] = re[j]!; re[j] = t; t = im[i]!; im[i] = im[j]!; im[j] = t; } }
    const sign = inverse ? 1 : -1;
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let s = 0; s < n; s += size) {
        for (let k = 0; k < half; k++) {
          const c = this.cos[k * step]!, sn = sign * this.sin[k * step]!;
          const a = s + k, b = a + half;
          const tr = re[b]! * c - im[b]! * sn, ti = re[b]! * sn + im[b]! * c;
          re[b] = re[a]! - tr; im[b] = im[a]! - ti; re[a] = re[a]! + tr; im[a] = im[a]! + ti;
        }
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i]! /= n; im[i]! /= n; }
  }
}

/**
 * Uniformly partitioned FFT convolution (overlap-add) of a mono signal with an impulse response of any length.
 * Works per sample; `latency` = the block size (set the device definition's `latency` from it, so the shell aligns
 * the rest of the mix). `load` replaces the impulse response (allocates).
 */
export class Convolver {
  readonly latency: number;
  private readonly fft: Fft; private readonly B: number; private readonly N: number;
  private parts: { re: Float32Array; im: Float32Array }[] = [];
  private hist: { re: Float32Array; im: Float32Array }[] = [];
  private hp = 0;
  private readonly inBuf: Float32Array; private readonly outBuf: Float32Array; private readonly tail: Float32Array;
  private readonly accRe: Float32Array; private readonly accIm: Float32Array;
  private pos = 0;
  constructor(ir: Float32Array, block = 256) {
    this.B = 1 << Math.ceil(Math.log2(Math.max(16, block)));
    this.N = this.B * 2; this.latency = this.B;
    this.fft = new Fft(this.N);
    this.inBuf = new Float32Array(this.B); this.outBuf = new Float32Array(this.B); this.tail = new Float32Array(this.B);
    this.accRe = new Float32Array(this.N); this.accIm = new Float32Array(this.N);
    this.load(ir);
  }
  load(ir: Float32Array): void {
    const B = this.B, N = this.N, P = Math.max(1, Math.ceil(ir.length / B));
    this.parts = []; this.hist = [];
    for (let p = 0; p < P; p++) {
      const re = new Float32Array(N), im = new Float32Array(N);
      re.set(ir.subarray(p * B, Math.min(ir.length, (p + 1) * B)));
      this.fft.transform(re, im);
      this.parts.push({ re, im });
      this.hist.push({ re: new Float32Array(N), im: new Float32Array(N) });
    }
    this.hp = 0; this.pos = 0; this.inBuf.fill(0); this.outBuf.fill(0); this.tail.fill(0);
  }
  process(x: number): number {
    const y = this.outBuf[this.pos]!;
    this.inBuf[this.pos] = x;
    if (++this.pos === this.B) { this.pos = 0; this.block(); }
    return y;
  }
  private block(): void {
    const B = this.B, N = this.N, P = this.parts.length;
    this.hp = (this.hp + P - 1) % P;
    const h = this.hist[this.hp]!;
    h.re.fill(0); h.im.fill(0); h.re.set(this.inBuf);
    this.fft.transform(h.re, h.im);
    const ar = this.accRe, ai = this.accIm; ar.fill(0); ai.fill(0);
    for (let p = 0; p < P; p++) {
      const x = this.hist[(this.hp + p) % P]!, k = this.parts[p]!;
      for (let i = 0; i < N; i++) { ar[i]! += x.re[i]! * k.re[i]! - x.im[i]! * k.im[i]!; ai[i]! += x.re[i]! * k.im[i]! + x.im[i]! * k.re[i]!; }
    }
    this.fft.transform(ar, ai, true);
    for (let i = 0; i < B; i++) { this.outBuf[i] = ar[i]! + this.tail[i]!; this.tail[i] = ar[i + B]!; }
  }
  reset(): void { for (const h of this.hist) { h.re.fill(0); h.im.fill(0); } this.inBuf.fill(0); this.outBuf.fill(0); this.tail.fill(0); this.pos = 0; }
}

/**
 * A synthetic room: exponentially decaying stereo noise with a short pre-delay and a high-frequency roll-off that
 * grows with time. `seconds` is the RT60. Deterministic per seed. Returns [left, right].
 */
export function makeImpulse(sampleRate: number, seconds: number, opts: { predelayMs?: number; damping?: number; seed?: number } = {}): [Float32Array, Float32Array] {
  const n = Math.max(1, Math.round(sampleRate * clamp(seconds, 0.05, 20))), pre = Math.round(((opts.predelayMs ?? 8) / 1000) * sampleRate);
  const damp = clamp(opts.damping ?? 0.5, 0, 1);
  const out: [Float32Array, Float32Array] = [new Float32Array(n + pre), new Float32Array(n + pre)];
  for (let c = 0; c < 2; c++) {
    const ch = out[c]!;
    const rnd = new Noise((opts.seed ?? 1) * 7919 + c * 104729 + 1);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const env = Math.exp((-6.9 * i) / n);
      const a = 1 - clamp(0.05 + damp * 0.9 * t, 0, 0.98);
      lp += a * (rnd.next() - lp);
      ch[pre + i] = lp * env;
    }
    // Normalise to unit energy so the wet level does not depend on the length.
    let e = 0; for (const v of ch) e += v * v;
    const g = 1 / Math.sqrt(e || 1); for (let i = 0; i < ch.length; i++) ch[i]! *= g;
  }
  return out;
}

/** YIN pitch of a mono buffer, or null when it is not periodic enough. Allocates; call it off the render path or rarely. */
export function detectPitch(x: Float32Array, sampleRate: number, minHz = 40, maxHz = 2000, threshold = 0.15): { hz: number; clarity: number } | null {
  const tmin = Math.max(2, Math.floor(sampleRate / maxHz)), tmax = Math.min(Math.floor(x.length / 2), Math.ceil(sampleRate / minHz));
  if (tmax <= tmin + 2) return null;
  const W = x.length - tmax, d = new Float64Array(tmax + 1);
  for (let t = 1; t <= tmax; t++) { let s = 0; for (let i = 0; i < W; i++) { const v = x[i]! - x[i + t]!; s += v * v; } d[t] = s; }
  let run = 0; const cm = new Float64Array(tmax + 1); cm[0] = 1;
  for (let t = 1; t <= tmax; t++) { run += d[t]!; cm[t] = run > 0 ? (d[t]! * t) / run : 1; }
  let tau = -1;
  for (let t = tmin; t <= tmax; t++) if (cm[t]! < threshold) { while (t + 1 <= tmax && cm[t + 1]! < cm[t]!) t++; tau = t; break; }
  if (tau < 0) { let best = tmin; for (let t = tmin; t <= tmax; t++) if (cm[t]! < cm[best]!) best = t; if (cm[best]! > 0.4) return null; tau = best; }
  const a = cm[tau - 1] ?? cm[tau]!, b = cm[tau]!, c = cm[tau + 1] ?? cm[tau]!;
  const den = a - 2 * b + c, shift = den !== 0 ? (0.5 * (a - c)) / den : 0;
  return { hz: sampleRate / (tau + clamp(shift, -1, 1)), clarity: clamp(1 - b, 0, 1) };
}

// ---------------------------------------------------------------- playback

/** 4-point Hermite interpolation between y1 and y2 at fraction t. */
export const hermite = (y0: number, y1: number, y2: number, y3: number, t: number): number => {
  const c1 = 0.5 * (y2 - y0), c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3, c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
  return ((c3 * t + c2) * t + c1) * t + y1;
};

/** Read interleaved stereo `pcm` at fractional frame `pos` with Hermite interpolation; out of range reads 0. */
export function readStereo(pcm: Float32Array, pos: number, out: [number, number]): [number, number] {
  const frames = pcm.length >> 1, i = Math.floor(pos), t = pos - i;
  for (let c = 0; c < 2; c++) {
    const at = (k: number) => (k >= 0 && k < frames ? pcm[k * 2 + c]! : 0);
    out[c] = hermite(at(i - 1), at(i), at(i + 1), at(i + 2), t);
  }
  return out;
}

/** Plays a stereo sample at a rate (1 = original pitch), with an optional loop; `next()` → [l, r]. */
export class SamplePlayer {
  pos = 0; rate = 1; playing = false;
  loopStart = -1; loopEnd = -1;
  private readonly o: [number, number] = [0, 0];
  constructor(public pcm: Float32Array | null = null) {}
  play(pcm: Float32Array | null, rate = 1, start = 0): void { if (pcm) this.pcm = pcm; this.rate = rate; this.pos = start; this.playing = !!this.pcm; }
  stop(): void { this.playing = false; }
  next(): [number, number] {
    const o = this.o, p = this.pcm;
    if (!this.playing || !p) { o[0] = o[1] = 0; return o; }
    readStereo(p, this.pos, o);
    this.pos += this.rate;
    if (this.loopEnd > this.loopStart && this.loopStart >= 0 && this.pos >= this.loopEnd) this.pos -= this.loopEnd - this.loopStart;
    else if (this.pos >= p.length >> 1) this.playing = false;
    return o;
  }
}

/**
 * Granular playback from a stereo buffer: Hann-windowed grains of `size` ms spawned `density` per second around a
 * read `position` (0..1), each with `pitch` (ratio), random `spray` (0..1 of the buffer) and stereo `spread` (0..1).
 * Seeded, so a render repeats. `next()` → [l, r].
 */
export class Grains {
  size = 80; density = 20; position = 0; pitch = 1; spray = 0.02; spread = 0.3; level = 1;
  private readonly g: { on: boolean; pos: number; age: number; len: number; rate: number; pan: number }[];
  private until = 0; private readonly rnd: Noise; private readonly o: [number, number] = [0, 0]; private readonly s: [number, number] = [0, 0];
  constructor(readonly sampleRate: number, public pcm: Float32Array | null = null, voices = 48, seed = 1) {
    this.g = Array.from({ length: voices }, () => ({ on: false, pos: 0, age: 0, len: 1, rate: 1, pan: 0 }));
    this.rnd = new Noise(seed);
  }
  next(): [number, number] {
    const o = this.o; o[0] = o[1] = 0;
    const p = this.pcm; if (!p || p.length < 4) return o;
    const frames = p.length >> 1;
    if (--this.until <= 0) {
      this.until = Math.max(1, Math.round(this.sampleRate / Math.max(0.1, this.density)));
      const v = this.g.find((x) => !x.on);
      if (v) {
        v.on = true; v.age = 0; v.len = Math.max(16, Math.round((this.size / 1000) * this.sampleRate)); v.rate = this.pitch;
        v.pos = clamp(this.position + this.spray * this.rnd.next() * 0.5, 0, 1) * (frames - 1);
        v.pan = this.spread * this.rnd.next();
      }
    }
    const norm = this.level / Math.sqrt(Math.max(1, (this.density * this.size) / 1000));
    for (const v of this.g) {
      if (!v.on) continue;
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * v.age) / v.len);
      readStereo(p, v.pos, this.s);
      const l = Math.sqrt(0.5 * (1 - v.pan)), r = Math.sqrt(0.5 * (1 + v.pan));
      o[0] += this.s[0] * w * norm * l * Math.SQRT2; o[1] += this.s[1] * w * norm * r * Math.SQRT2;
      v.pos += v.rate;
      if (++v.age >= v.len || v.pos >= frames - 1 || v.pos < 0) v.on = false;
    }
    return o;
  }
  reset(): void { for (const v of this.g) v.on = false; this.until = 0; }
}

/** A morphing wavetable: `frames` single-cycle tables of equal length; `next(freq, position 0..1)`. Linear in both axes. */
export class Wavetable {
  phase = 0;
  constructor(readonly sampleRate: number, readonly frames: readonly Float32Array[]) {
    if (!frames.length || frames.some((f) => f.length !== frames[0]!.length)) throw new Error('Wavetable: frames must be non-empty and the same length');
  }
  next(freq: number, position = 0): number {
    const f = this.frames, n = f[0]!.length;
    const fp = clamp(position, 0, 1) * (f.length - 1), fi = Math.floor(fp), ff = fp - fi;
    const a = f[fi]!, b = f[Math.min(f.length - 1, fi + 1)]!;
    const x = this.phase * n, i = Math.floor(x), t = x - i, j = (i + 1) % n;
    const va = a[i]! + (a[j]! - a[i]!) * t, vb = b[i]! + (b[j]! - b[i]!) * t;
    this.phase += freq / this.sampleRate; this.phase -= Math.floor(this.phase);
    return va + (vb - va) * ff;
  }
}

// ---------------------------------------------------------------- modulation and models

/** Note lengths for tempo sync, in beats (quarter notes). */
export const DIVISIONS = { '4/1': 16, '2/1': 8, '1/1': 4, '1/2': 2, '1/4': 1, '1/8': 0.5, '1/16': 0.25, '1/32': 0.125, '1/4t': 2 / 3, '1/8t': 1 / 3, '1/16t': 1 / 6, '1/4d': 1.5, '1/8d': 0.75 } as const;
export type Division = keyof typeof DIVISIONS;
/** Frequency in Hz of one cycle per `division` at `bpm`. */
export const syncHz = (bpm: number, division: Division | number): number => bpm / 60 / (typeof division === 'number' ? division : DIVISIONS[division]);

/**
 * LFO: 0 sine, 1 triangle, 2 saw up, 3 square, 4 sample & hold. Output −1..1. `sync(frame, bpm, division)` locks the
 * phase to the song position (ctx.frame), so it lines up on every play and render.
 */
export class Lfo {
  phase = 0; private held = 0; private readonly rnd: Noise;
  constructor(readonly sampleRate: number, public shape = 0, seed = 7) { this.rnd = new Noise(seed); }
  sync(frame: number, bpm: number, division: Division | number): void {
    const beats = typeof division === 'number' ? division : DIVISIONS[division];
    const cyc = (frame / this.sampleRate) * (bpm / 60) / beats; this.phase = cyc - Math.floor(cyc);
  }
  next(hz: number): number {
    const t = this.phase;
    this.phase += hz / this.sampleRate;
    if (this.phase >= 1) { this.phase -= Math.floor(this.phase); this.held = this.rnd.next(); }
    switch (this.shape) {
      case 1: return t < 0.5 ? 4 * t - 1 : 3 - 4 * t;
      case 2: return 2 * t - 1;
      case 3: return t < 0.5 ? 1 : -1;
      case 4: return this.held;
      default: return Math.sin(2 * Math.PI * t);
    }
  }
}

/**
 * Karplus–Strong plucked string with a fractional delay (in tune) and a damping filter. `pluck(freq, vel)` excites it,
 * `next()` renders. `decay` is the T60 in seconds; `brightness` 0..1.
 */
export class Pluck {
  decay = 2; brightness = 0.5;
  private readonly buf: Float32Array; private w = 0; private d = 100; private fb = 0.99; private lp = 0; private readonly rnd: Noise;
  private ap = 0; private apz = 0; private z = 0;
  constructor(readonly sampleRate: number, minHz = 20, seed = 3) { this.buf = new Float32Array(Math.ceil(sampleRate / minHz) + 4); this.rnd = new Noise(seed); }
  pluck(freq: number, vel = 1): void {
    const total = this.sampleRate / clamp(freq, 20, this.sampleRate / 4) - 0.5; // −0.5: the averaging filter's delay
    const n = Math.floor(total), frac = total - n;
    this.d = clamp(n, 2, this.buf.length - 2);
    this.ap = (1 - frac) / (1 + frac); this.apz = 0; this.z = 0;
    this.fb = Math.pow(0.001, 1 / (freq * Math.max(0.05, this.decay)));
    const b = clamp(this.brightness, 0, 1);
    let lp = 0;
    const len = this.buf.length;
    for (let i = 0; i <= this.d + 1; i++) { lp += (0.2 + 0.8 * b) * (this.rnd.next() - lp); this.buf[(this.w - 1 - i + len * 2) % len] = lp * vel; }
  }
  next(): number {
    const n = this.buf.length;
    const x0 = this.buf[(this.w - this.d + n) % n]!, x1 = this.buf[(this.w - this.d - 1 + n) % n]!;
    const avg = 0.5 * (x0 + x1);
    const y = this.ap * avg + this.z - this.ap * this.apz; this.apz = y; this.z = avg; // fractional-delay all-pass
    const b = 0.3 + 0.7 * this.brightness;
    this.lp += b * (y - this.lp);
    const out = this.lp * this.fb;
    this.buf[this.w] = out; this.w = (this.w + 1) % n;
    return out;
  }
  reset(): void { this.buf.fill(0); this.lp = this.z = this.apz = 0; }
}
