import { hash32, toUnit } from './identity.ts';

/**
 * Correlated, seeded slow fluctuation (§3.2 continuous variation): breath pressure, bow speed wobble,
 * string beating, drift of intonation. Not white noise: a sum of smooth value-noise octaves (1/f-like),
 * each a Catmull-Rom curve through hashed knots. The knots are a pure function of `(seed, octave, k)`
 * and are spaced in whole samples, so the curve is the same at any block size and `seek` lands exactly
 * where `next` would have arrived.
 *
 * Output is in [-1, 1], mean 0. `rate` is the fastest component in Hz (its knot rate); each further
 * octave is half as fast and `persistence` times as strong. With `shared` > 0 the output is correlated
 * with every other modulator built with the same `sharedSeed` (the common intention of an ensemble):
 * `√shared · common + √(1 − shared) · own`.
 */
export interface OrganicOptions {
  readonly seed?: number;
  /** Knot rate of the fastest octave, Hz (default 4). */
  readonly rate?: number;
  /** Number of octaves (1–8, default 3). */
  readonly octaves?: number;
  /** Amplitude ratio between successive (slower) octaves (default 1.4: slower movement is larger, as in 1/f drift). */
  readonly persistence?: number;
  /** Correlation with the shared stream, 0–1 (default 0). */
  readonly shared?: number;
  readonly sharedSeed?: number;
}

const MAX_OCT = 8;

export class OrganicModulator {
  private readonly len = new Int32Array(MAX_OCT * 2);
  private readonly inv = new Float64Array(MAX_OCT * 2);
  private readonly amp = new Float64Array(MAX_OCT * 2);
  private readonly count = new Int32Array(MAX_OCT * 2);
  private readonly k = new Float64Array(MAX_OCT * 2);
  /** Four knots per stream: k-1, k, k+1, k+2. */
  private readonly knots = new Float64Array(MAX_OCT * 2 * 4);
  private readonly seeds = new Uint32Array(2);
  private oct = 3;
  private wOwn = 1;
  private wShared = 0;
  /** The last value `next` returned. */
  value = 0;

  constructor(readonly sampleRate: number, opts: OrganicOptions = {}) { this.configure(opts); }

  /** Change shape or seed and restart at t = 0. */
  configure(opts: OrganicOptions): void {
    const rate = Math.min(this.sampleRate / 8, Math.max(1e-3, opts.rate ?? 4));
    this.oct = Math.max(1, Math.min(MAX_OCT, Math.round(opts.octaves ?? 3)));
    const pers = Math.max(0.1, Math.min(4, opts.persistence ?? 1.4));
    const shared = Math.max(0, Math.min(1, opts.shared ?? 0));
    this.wShared = Math.sqrt(shared);
    this.wOwn = Math.sqrt(1 - shared);
    this.seeds[0] = (opts.seed ?? 1) >>> 0;
    this.seeds[1] = (opts.sharedSeed ?? 0x5eed) >>> 0;
    let total = 0;
    for (let o = 0; o < this.oct; o++) total += Math.pow(pers, o);
    for (let s = 0; s < 2; s++) {
      for (let o = 0; o < this.oct; o++) {
        const i = s * MAX_OCT + o;
        this.len[i] = Math.max(2, Math.round(this.sampleRate / (rate / Math.pow(2, o))));
        this.inv[i] = 1 / this.len[i]!;
        this.amp[i] = Math.pow(pers, o) / total;
      }
    }
    this.seek(0);
  }

  /** Restart with another seed (a new note's own fluctuation), same shape. */
  reseed(seed: number): void { this.seeds[0] = seed >>> 0; this.seek(0); }

  private knot(s: number, o: number, k: number): number {
    return 2 * toUnit(hash32(this.seeds[s]!, o, k)) - 1;
  }

  /** Jump to sample `t` since the start (exactly where `next` would be after `t` calls). */
  seek(t: number): void {
    t = Math.max(0, Math.floor(t));
    for (let s = 0; s < 2; s++) {
      if (s === 1 && this.wShared === 0) continue;
      for (let o = 0; o < this.oct; o++) {
        const i = s * MAX_OCT + o;
        const L = this.len[i]!;
        const k = Math.floor(t / L);
        this.k[i] = k;
        this.count[i] = t - k * L;
        for (let j = 0; j < 4; j++) this.knots[i * 4 + j] = this.knot(s, o, k - 1 + j);
      }
    }
    this.value = 0;
  }

  /** One sample. */
  next(): number {
    let own = 0; let common = 0;
    for (let s = 0; s < 2; s++) {
      if (s === 1 && this.wShared === 0) break;
      let acc = 0;
      for (let o = 0; o < this.oct; o++) {
        const i = s * MAX_OCT + o;
        const b = i * 4;
        const x = this.count[i]! * this.inv[i]!;
        const p0 = this.knots[b]!; const p1 = this.knots[b + 1]!; const p2 = this.knots[b + 2]!; const p3 = this.knots[b + 3]!;
        // Catmull-Rom through p1 → p2.
        acc += this.amp[i]! * (p1 + 0.5 * x * (p2 - p0 + x * (2 * p0 - 5 * p1 + 4 * p2 - p3 + x * (3 * (p1 - p2) + p3 - p0))));
        if (++this.count[i]! >= this.len[i]!) {
          this.count[i] = 0;
          const k = ++this.k[i]!;
          this.knots[b] = p1; this.knots[b + 1] = p2; this.knots[b + 2] = p3;
          this.knots[b + 3] = this.knot(s, o, k + 2);
        }
      }
      if (s === 0) own = acc; else common = acc;
    }
    const v = this.wOwn * own + this.wShared * common;
    return (this.value = v < -1 ? -1 : v > 1 ? 1 : v);
  }
}
