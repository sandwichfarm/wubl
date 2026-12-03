/**
 * Wavetables: 16 original tables, 64 frames each, made procedurally (no samples,
 * no network). A table is stored as one harmonic spectrum per frame; the playable
 * single-cycle waves are made from it on demand, one band-limited version
 * ("mip") per octave, so a high note never contains harmonics above Nyquist.
 *
 * Making a table (its spectra) costs a few ms and happens when an oscillator picks
 * it. Each mip is one inverse FFT (≤ 2048 points, tens of µs) the first time a
 * note needs that frame at that octave, and is cached after that.
 */

export const FRAMES = 64;
export const BASE = 2048;
export const MAX_H = BASE / 2;
/** Mip L keeps harmonics 1..(MAX_H >> L). */
export const LEVELS = 11;
/** At least 16 samples per cycle of the top harmonic (≥ 4 at the lowest mip), so linear reads stay clean. */
const mipSize = (L: number): number => Math.max(64, Math.min(4096, 16 * (MAX_H >> L)));

// ---------------------------------------------------------------- FFT

const fftCache = new Map<number, { cos: Float64Array; sin: Float64Array; rev: Uint32Array }>();
function plan(n: number) {
  let p = fftCache.get(n);
  if (p) return p;
  const cos = new Float64Array(n / 2); const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
  const rev = new Uint32Array(n); const bits = Math.log2(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
  p = { cos, sin, rev };
  fftCache.set(n, p);
  return p;
}
/** In-place complex FFT. `inverse` uses e^{+i}, unscaled. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length; const { cos, sin, rev } = plan(n);
  for (let i = 0; i < n; i++) { const j = rev[i]!; if (j > i) { let t = re[i]!; re[i] = re[j]!; re[j] = t; t = im[i]!; im[i] = im[j]!; im[j] = t; } }
  const s = inverse ? 1 : -1;
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1; const step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step]!; const wi = s * sin[k * step]!;
        const a = i + k; const b = a + half;
        const xr = re[b]! * wr - im[b]! * wi; const xi = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - xr; im[b] = im[a]! - xi; re[a] = re[a]! + xr; im[a] = im[a]! + xi;
      }
    }
  }
}

// ---------------------------------------------------------------- tables

/** Harmonic spectrum of one frame: cos and sin amplitudes of harmonics 0..MAX_H (index 0 unused). */
interface Spectrum { a: Float32Array; b: Float32Array }

/** One frame's spectrum from a time-domain cycle (BASE samples). */
function analyse(x: Float64Array): Spectrum {
  const re = Float64Array.from(x); const im = new Float64Array(BASE);
  fft(re, im);
  const a = new Float32Array(MAX_H + 1); const b = new Float32Array(MAX_H + 1);
  for (let h = 1; h < MAX_H; h++) { a[h] = (2 * re[h]!) / BASE; b[h] = (-2 * im[h]!) / BASE; }
  return { a, b };
}
/** A spectrum of sine partials with the given amplitudes (index = harmonic). */
function sines(amp: (h: number) => number): Spectrum {
  const a = new Float32Array(MAX_H + 1); const b = new Float32Array(MAX_H + 1);
  for (let h = 1; h <= MAX_H; h++) b[h] = amp(h);
  return { a, b };
}
const cycle = (f: (p: number) => number): Float64Array => { const x = new Float64Array(BASE); for (let i = 0; i < BASE; i++) x[i] = f(i / BASE); return x; };
const frac = (x: number): number => x - Math.floor(x);
const saw = (p: number): number => 1 - 2 * frac(p);
/** xorshift: the same pseudo-random harmonics every time (no Math.random). */
function rng(seed: number): () => number { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

// Vowel formants (Hz): A E I O U.
const VOWELS = [[800, 1150, 2900], [400, 2100, 2800], [300, 2300, 3000], [450, 800, 2830], [325, 700, 2530]];

type Gen = (t: number, k: number) => Spectrum;
/** Each generator makes frame `k` (0..63) at position `t` (0..1). */
const GENERATORS: readonly Gen[] = [
  // BASIC: sine → triangle → saw → square.
  (t) => {
    const shapes: ((h: number) => number)[] = [
      (h) => (h === 1 ? 1 : 0),
      (h) => (h % 2 ? ((h - 1) / 2) % 2 ? -1 / (h * h) : 1 / (h * h) : 0) * (8 / (Math.PI * Math.PI)),
      (h) => 2 / (Math.PI * h) * (h % 2 ? 1 : -1),
      (h) => (h % 2 ? 4 / (Math.PI * h) : 0),
    ];
    const x = t * 3; const i = Math.min(2, Math.floor(x)); const f = x - i;
    return sines((h) => lerp(shapes[i]!(h), shapes[i + 1]!(h), f));
  },
  // PWM: pulse width 50% → 2%.
  (t) => { const w = lerp(0.5, 0.02, t); const a = new Float32Array(MAX_H + 1); const b = new Float32Array(MAX_H + 1); for (let h = 1; h <= MAX_H; h++) { const c = (2 / (Math.PI * h)) * Math.sin(Math.PI * h * w); a[h] = c * Math.cos(Math.PI * h * w); b[h] = c * Math.sin(Math.PI * h * w); } return { a, b }; },
  // ADDITIVE: a saw built one harmonic at a time.
  (t) => { const n = 1 + t * 63; return sines((h) => (h <= n ? 1 / h : h < n + 1 ? (n + 1 - h) / h : 0)); },
  // FORMANT: a buzz through vowel formants A → E → I → O → U.
  (t) => {
    const x = t * 4; const i = Math.min(3, Math.floor(x)); const f = x - i;
    const F = VOWELS[i]!.map((v, j) => lerp(v, VOWELS[i + 1]![j]!, f));
    const f0 = 110;
    return sines((h) => { const hz = h * f0; let g = 0; F.forEach((c, j) => { const bw = 80 + c * 0.06; g += Math.exp(-((hz - c) ** 2) / (2 * bw * bw)) / (j + 1); }); return (g + 0.02) / Math.sqrt(h); });
  },
  // SYNC: a saw hard-synced at ratio 1 → 8.
  (t) => { const r = 1 + 7 * t; return analyse(cycle((p) => saw(p * r))); },
  // FM: a 2:1 FM pair, index 0 → 8.
  (t) => { const I = 8 * t * t; return analyse(cycle((p) => Math.sin(2 * Math.PI * p + I * Math.sin(4 * Math.PI * p)))); },
  // BELL: ratios 3 and 7 for a metallic edge.
  (t) => { const I = 6 * t; return analyse(cycle((p) => Math.sin(2 * Math.PI * p + I * Math.sin(6 * Math.PI * p) + 0.5 * I * Math.sin(14 * Math.PI * p)))); },
  // GROWL: a phase-distortion resonant saw, the resonance sweeping up.
  (t) => { const r = 1 + 14 * t; return analyse(cycle((p) => Math.sin(2 * Math.PI * frac(p * r)) * (1 - p) * 1.2 + (1 - t) * 0.3 * saw(p))); },
  // DIGITAL: a saw-sine blend, stepped and crushed harder through the table.
  (t) => { const steps = Math.round(lerp(64, 6, t)); const levels = Math.round(lerp(64, 3, t)); return analyse(cycle((p) => { const q = Math.floor(p * steps) / steps; const v = 0.6 * Math.sin(2 * Math.PI * q) + 0.4 * saw(q); return Math.round(v * levels) / levels; })); },
  // ORGAN: drawbar registrations, mellow flute → full → bright.
  (t) => {
    const regs = [[1, 0.6, 0, 0.2, 0, 0, 0, 0], [1, 0.8, 0.6, 0.5, 0.3, 0.2, 0, 0.1], [0.8, 1, 0.8, 0.9, 0.6, 0.7, 0.5, 0.6], [0.4, 0.5, 1, 0.6, 1, 0.8, 0.9, 1]];
    const H = [1, 2, 3, 4, 6, 8, 10, 12];
    const x = t * 3; const i = Math.min(2, Math.floor(x)); const f = x - i;
    return sines((h) => { const j = H.indexOf(h); return j < 0 ? 0 : lerp(regs[i]![j]!, regs[i + 1]![j]!, f) * 0.5; });
  },
  // COMB: a saw with comb notches sliding through it.
  (t) => sines((h) => (1 / h) * Math.abs(Math.cos(Math.PI * h * lerp(0.02, 0.5, t)))),
  // SHIMMER: a band of seeded random partials moving up the spectrum.
  (t) => { const r = rng(0x5eed); const amps = Array.from({ length: MAX_H + 1 }, () => r()); const c = lerp(2, 60, t); return sines((h) => amps[h]! * Math.exp(-((Math.log2(h) - Math.log2(c)) ** 2) / 0.5) / Math.sqrt(h)); },
  // FOLD: a sine wavefolded harder through the table.
  (t) => { const g = 1 + 7 * t; return analyse(cycle((p) => Math.sin(g * (Math.PI / 2) * Math.sin(2 * Math.PI * p)))); },
  // BUZZ: flat harmonics up to N, N sweeping 2 → 200.
  (t) => { const n = Math.round(2 * Math.pow(100, t)); return sines((h) => (h <= n ? 1 / Math.sqrt(n) : 0)); },
  // DUAL SAW: a second saw sliding to half a cycle away (the octave up at the end).
  (t) => sines((h) => (2 / (Math.PI * h)) * Math.abs(Math.cos(Math.PI * h * t * 0.5))),
  // CHIP: 8-bit style pulses (12.5%, 25%, 50%) then a 4-bit triangle, stepped between.
  (_t, k) => {
    const seg = Math.min(3, Math.floor(k / 16));
    if (seg === 3) return analyse(cycle((p) => { const tri = p < 0.5 ? 4 * p - 1 : 3 - 4 * p; return Math.round(tri * 7.5) / 7.5; }));
    const w = [0.125, 0.25, 0.5][seg]!;
    return analyse(cycle((p) => (frac(p) < w ? 1 : -1)));
  },
];
export const TABLE_COUNT = GENERATORS.length;

/** A playable table: per-frame spectra plus a lazy cache of band-limited cycles. */
export class Wavetable {
  readonly spectra: Spectrum[];
  private readonly mips: (Float32Array | null)[];
  private readonly gain: Float32Array;
  constructor(readonly id: number) {
    const gen = GENERATORS[id] ?? GENERATORS[0]!;
    this.spectra = Array.from({ length: FRAMES }, (_, k) => gen(k / (FRAMES - 1), k));
    // Equal loudness through the table: every frame to the RMS of a 0.6-peak sine, then lifted towards full scale.
    this.gain = new Float32Array(FRAMES);
    for (let k = 0; k < FRAMES; k++) {
      const s = this.spectra[k]!; let e = 0;
      for (let h = 1; h <= MAX_H; h++) e += s.a[h]! ** 2 + s.b[h]! ** 2;
      this.gain[k] = e > 1e-12 ? 0.6 / Math.sqrt(e) : 0;
    }
    this.mips = new Array<Float32Array | null>(FRAMES * LEVELS).fill(null);
    // ...but never past full scale: narrow pulses and buzzes are all peak. (Measured on the
    // 128-harmonic mip, a close bound; the cycle made for it is dropped.)
    for (let k = 0; k < FRAMES; k++) {
      let peak = 0;
      for (const v of this.cycle(k, 3)) peak = Math.max(peak, Math.abs(v));
      this.mips[k * LEVELS + 3] = null;
      if (peak > 0.98) this.gain[k] = (this.gain[k]! * 0.98) / peak;
    }
  }
  /** The band-limited cycle for `frame` at mip `level`; its length is a power of two. */
  cycle(frame: number, level: number): Float32Array {
    const key = frame * LEVELS + level;
    let m = this.mips[key];
    if (m) return m;
    const n = mipSize(level); const H = Math.min(MAX_H >> level, n / 2 - 1);
    const re = new Float64Array(n); const im = new Float64Array(n);
    const s = this.spectra[frame]!; const g = this.gain[frame]!;
    // x(p) = Σ a cos + b sin  →  X[h] = (a - i b)/2, X[n-h] = conj.
    for (let h = 1; h <= H; h++) { re[h] = (s.a[h]! * g) / 2; im[h] = (-s.b[h]! * g) / 2; re[n - h] = re[h]!; im[n - h] = -im[h]!; }
    fft(re, im, true);
    m = new Float32Array(n + 1);
    for (let i = 0; i < n; i++) m[i] = re[i]!;
    m[n] = m[0]!; // guard sample: interpolation never wraps
    this.mips[key] = m;
    return m;
  }
}

/** Pick the mip for a fundamental `hz`: the most harmonics that stay below Nyquist. */
export function levelFor(hz: number, sr: number): number {
  const room = (sr * 0.5) / Math.max(1, hz);
  if (room >= MAX_H) return 0;
  const L = Math.ceil(Math.log2(MAX_H / Math.max(1, room)));
  return L < 0 ? 0 : L >= LEVELS ? LEVELS - 1 : L;
}

const cache = new Map<number, Wavetable>();
/**
 * Build every table ahead, one per idle slice, so picking one later (a preset, a menu)
 * never builds inside a render. Browser only; tables are pure, so this can't change the sound.
 */
export function prebuild(): void {
  if (typeof window === 'undefined' || typeof setTimeout === 'undefined') return;
  let id = 0;
  const next = (): void => { while (id < TABLE_COUNT && cache.has(id)) id++; if (id >= TABLE_COUNT) return; table(id); setTimeout(next, 40); };
  setTimeout(next, 400);
}
/** Tables are pure functions of their id, so instances in one frame share them. */
export function table(id: number): Wavetable {
  let t = cache.get(id);
  if (!t) { t = new Wavetable(id); cache.set(id, t); }
  return t;
}
