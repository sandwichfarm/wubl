/**
 * Small helpers shared by SKIN's resonating objects: seeded noise, Bessel functions for membrane mode
 * shapes, smooth deterministic noise over a position, and a band-pass resonator. Nothing here reads
 * the clock or `Math.random`: every stream is seeded from an event or an identity.
 */
import { mix32 } from '@wubl/device';

export const TAU = 2 * Math.PI;

export const clamp01 = (x: number): number => (Number.isFinite(x) ? (x < 0 ? 0 : x > 1 ? 1 : x) : 0);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (x: number): number => { const t = clamp01(x); return t * t * (3 - 2 * t); };
/** Per-sample coefficient of a one-pole smoother with time constant `ms`. */
export const tc = (ms: number, sr: number): number => 1 - Math.exp(-1000 / (Math.max(0.01, ms) * sr));
/** Per-sample multiplier reaching −60 dB after `s` seconds. */
export const decay60 = (s: number, sr: number): number => Math.pow(10, -3 / (Math.max(1e-3, s) * sr));

/** xorshift32, reseeded per event so a stream never depends on how many events came before. */
export class Rng {
  private s = 1;
  seed(x: number): this { this.s = mix32(x >>> 0) || 0x2545f491; return this; }
  /** Uniform in [0, 1). */
  unit(): number { let s = this.s; s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; this.s = s; return s / 4294967296; }
  /** Uniform in [−1, 1). */
  bipolar(): number { return 2 * this.unit() - 1; }
}

/** Bessel function of the first kind, J_m(x), by its power series (accurate for x < 20, m ≤ 12). */
export function besselJ(m: number, x: number): number {
  const h = x / 2;
  let term = 1;
  for (let i = 1; i <= m; i++) term *= h / i;
  let sum = term;
  const h2 = h * h;
  for (let k = 1; k < 60; k++) {
    term *= -h2 / (k * (k + m));
    sum += term;
    if (Math.abs(term) < 1e-16 * Math.max(1, Math.abs(sum))) break;
  }
  return sum;
}

/**
 * The modes of an ideal circular membrane fixed at its rim, lowest first: angular order m and the
 * Bessel zero j_mn (the mode's frequency is j_mn / j_01 times the fundamental).
 */
export const MEMBRANE: readonly { readonly m: number; readonly n: number; readonly j: number }[] = [
  [0, 1, 2.40483], [1, 1, 3.83171], [2, 1, 5.13562], [0, 2, 5.52008], [3, 1, 6.38016], [1, 2, 7.01559],
  [4, 1, 7.58834], [2, 2, 8.41724], [0, 3, 8.65373], [5, 1, 8.77148], [3, 2, 9.76102], [6, 1, 9.93611],
  [1, 3, 10.17347], [4, 2, 11.06471], [7, 1, 11.08637], [2, 3, 11.61984], [0, 4, 11.79153], [8, 1, 12.22509],
  [5, 2, 12.3386], [3, 3, 13.0152], [1, 4, 13.32369], [9, 1, 13.3543], [6, 2, 13.58929], [4, 3, 14.37254],
].map(([m, n, j]) => ({ m: m!, n: n!, j: j! }));

/**
 * The mode shape of membrane mode k at radius r (0 centre … 1 rim), normalised so modes compare, and
 * averaged over a contact of radius `area` (a stick tip is a point; a hand or a mallet covers more of
 * the head, which suppresses the modes whose shape changes sign within the contact).
 */
export function membraneShape(k: number, r: number, area: number): number {
  const md = MEMBRANE[k]!;
  const norm = Math.abs(besselJ(md.m + 1, md.j)) || 1;
  const phi = besselJ(md.m, md.j * clamp01(r)) / norm;
  const ka = md.j * Math.max(0, area);
  const avg = ka < 1e-6 ? 1 : (2 * besselJ(1, ka)) / ka;
  return phi * avg;
}

/** Smooth deterministic noise in [−1, 1] over a continuous position `x` (in cells), from a seed. */
export function valueNoise(seed: number, x: number): number {
  const i = Math.floor(x); const f = x - i;
  const a = mix32((seed ^ Math.imul(i, 0x9e3779b1)) >>> 0) / 2147483648 - 1;
  const b = mix32((seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0) / 2147483648 - 1;
  const t = f * f * (3 - 2 * f);
  return a + (b - a) * t;
}

/** A two-pole resonator (constant peak gain band-pass) with an exact-zero settle. */
export class Reso {
  private b0 = 0; private a1 = 0; private a2 = 0; private z1 = 0; private z2 = 0;
  constructor(readonly sampleRate: number) {}
  set(hz: number, q: number): void {
    const w = (TAU * Math.max(10, Math.min(hz, this.sampleRate * 0.45))) / this.sampleRate;
    const al = Math.sin(w) / (2 * Math.max(0.1, q));
    const a0 = 1 + al;
    this.b0 = al / a0; this.a1 = (-2 * Math.cos(w)) / a0; this.a2 = (1 - al) / a0;
  }
  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = -this.a1 * y + this.z2;
    this.z2 = -this.b0 * x - this.a2 * y;
    return y;
  }
  /** Zero the state when it is below `floor` (call when the input has been zero for a while). */
  settle(floor = 1e-9): void { if (Math.abs(this.z1) < floor && Math.abs(this.z2) < floor) { this.z1 = 0; this.z2 = 0; } }
  get quiet(): boolean { return this.z1 === 0 && this.z2 === 0; }
  reset(): void { this.z1 = 0; this.z2 = 0; }
}

/** One-pole low-pass state helper. */
export class OnePole {
  y = 0; a = 1;
  set(hz: number, sr: number): void { this.a = 1 - Math.exp((-TAU * Math.max(1, Math.min(hz, sr * 0.49))) / sr); }
  process(x: number): number { this.y += this.a * (x - this.y); if (Math.abs(this.y) < 1e-20) this.y = 0; return this.y; }
  reset(): void { this.y = 0; }
}
