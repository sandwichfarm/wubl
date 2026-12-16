/**
 * Excitation and contact (LI-001 §4.3): the energy that sets a resonator moving.
 *
 * `Exciter` writes one force pulse per event (hammer, pluck, strike, noise burst) into a preallocated
 * buffer at trigger time and plays it out sample by sample; feed it to a `Waveguide` or `ModalBank`.
 * Velocity is an instruction (§3.3): it changes the contact time, the pulse's shape and its spectrum,
 * not just its level. `Friction` is the bow's stick-slip. `MechanicalNoise` is incidental sound that
 * only ever follows an event (§7.7): it never loops and it ends in exact silence.
 */
import { Biquad } from '../dsp-more.ts';
import { mix32 } from './identity.ts';

/** A seeded xorshift32 step: deterministic noise in [-1, 1) for one event. */
function xs(s: number): number { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; return s >>> 0; }

export interface HammerOptions {
  /** Felt hardness 0 (soft: longer contact, exponent 2) … 1 (hard: shorter, exponent 3.5, more velocity-dependent). */
  readonly hardness?: number;
  /** Contact time of a medium blow (velocity 0.5) with medium felt (hardness 0.5), ms (default 2). */
  readonly contactMs?: number;
  /** How much the struck object gives way (string admittance, 0.1–2, default 0.6). */
  readonly admittance?: number;
}
export interface StrikeOptions {
  /** 0 soft mallet … 1 wooden stick tip (default 0.6). */
  readonly hardness?: number;
  /** Contact time at medium velocity, ms (default 1.2). */
  readonly contactMs?: number;
}
export interface PluckOptions {
  /** 0 a pick's narrow edge … 1 the soft flesh of a finger (default 0.5). */
  readonly width?: number;
  /** Plucking point as a fraction of the string from the bridge (0 for none); with `period`, adds the comb. */
  readonly position?: number;
  /** The string's period in samples (for the plucking-point comb). */
  readonly period?: number;
}
export interface NoiseBurstOptions {
  /** Length, ms (default 20). */
  readonly ms?: number;
  /** Band centre, Hz (default 2000). */
  readonly hz?: number;
  /** Band Q (default 0.7). */
  readonly q?: number;
  /** Seed for this burst (use the event's variation seed). */
  readonly seed?: number;
}

const DT = 0.002;

/**
 * One excitation at a time per instance (a retrigger adds to the tail still playing). Allocation-free:
 * the buffer is sized by `maxMs` up front.
 */
export class Exciter {
  private readonly buf: Float64Array;
  private readonly sim: Float64Array;
  private readonly band = new BandState();
  private len = 0;
  private pos = 0;
  /** Contact time of the last pulse, seconds. */
  contact = 0;

  constructor(readonly sampleRate: number, maxMs = 60) {
    this.buf = new Float64Array(Math.ceil((maxMs * sampleRate) / 1000) + 8);
    this.sim = new Float64Array(20000);
  }

  get active(): boolean { return this.pos < this.len; }

  /** Make room at the start of the buffer for a new pulse, keeping what is still playing. */
  private begin(): void {
    if (this.pos < this.len) {
      this.buf.copyWithin(0, this.pos, this.len);
      this.buf.fill(0, this.len - this.pos);
      this.len -= this.pos;
    } else { this.buf.fill(0, 0, this.len); this.len = 0; }
    this.pos = 0;
  }
  private add(i: number, v: number): void {
    if (i < 0 || i >= this.buf.length) return;
    this.buf[i] = this.buf[i]! + v;
    if (i + 1 > this.len) this.len = i + 1;
  }

  /**
   * A felt hammer thrown at a string (force = K·compressionᵖ against the string's admittance), simulated
   * per blow: a hard blow compresses the felt into its stiff range, so its pulse is shorter and peakier.
   * The pulse's area (momentum) grows with velocity.
   */
  hammer(velocity: number, o: HammerOptions = {}): void {
    const v = 0.02 + 0.98 * clamp01(velocity);
    const h = clamp01(o.hardness ?? 0.5);
    const p = 2 + 1.5 * h;
    const z = Math.max(0.1, Math.min(2, o.admittance ?? 0.6));
    const run = (speed: number, store: boolean): number => {
      let yh = 0; let vh = speed; let ys = 0; let n = 0; let started = false;
      for (let i = 0; i < this.sim.length; i++) {
        const c = yh - ys;
        const F = c > 0 ? Math.pow(c, p) : 0;
        if (F > 0) started = true; else if (started) break;
        if (store) this.sim[n] = F;
        n++;
        vh -= F * DT; yh += vh * DT; ys += F * z * DT;
      }
      return n;
    };
    const ref = run(0.5, false);
    const n = run(v, true);
    const ms = Math.max(0.05, (o.contactMs ?? 2) * (1.3 - 0.6 * h) * (n / Math.max(1, ref)));
    const len = Math.max(2, Math.min(this.buf.length - 1, Math.round((ms * this.sampleRate) / 1000)));
    this.begin();
    let area = 0;
    for (let i = 0; i < len; i++) {
      const x = ((i + 0.5) / len) * n - 0.5;
      const i0 = Math.max(0, Math.floor(x)); const fr = Math.max(0, x - i0);
      const a = this.sim[Math.min(n - 1, i0)]!; const b = this.sim[Math.min(n - 1, i0 + 1)]!;
      area += a + (b - a) * fr;
    }
    const scale = area > 0 ? v / area : 0;
    for (let i = 0; i < len; i++) {
      const x = ((i + 0.5) / len) * n - 0.5;
      const i0 = Math.max(0, Math.floor(x)); const fr = Math.max(0, x - i0);
      const a = this.sim[Math.min(n - 1, i0)]!; const b = this.sim[Math.min(n - 1, i0 + 1)]!;
      this.add(i, (a + (b - a) * fr) * scale);
    }
    this.contact = len / this.sampleRate;
  }

  /**
   * A stick or mallet: a raised-cosine contact whose length shrinks with hardness and velocity, plus a
   * contact click that only hard, fast strokes have. Area grows faster than velocity (v^1.3).
   */
  strike(velocity: number, o: StrikeOptions = {}): void {
    const v = clamp01(velocity); const h = clamp01(o.hardness ?? 0.6);
    const ms = Math.max(0.08, (o.contactMs ?? 1.2) * (1.35 - 0.7 * v) * (1.6 - 1.2 * h));
    const len = Math.max(2, Math.min(this.buf.length - 1, Math.round((ms * this.sampleRate) / 1000)));
    this.begin();
    const area = Math.pow(v, 1.3);
    for (let i = 0; i < len; i++) this.add(i, (area * 2 / len) * Math.pow(Math.sin((Math.PI * (i + 0.5)) / len), 2));
    // The click: a 2-sample spike scaled by hardness and velocity squared.
    const click = 0.35 * area * h * h * v;
    this.add(0, click); this.add(1, -0.5 * click);
    this.contact = len / this.sampleRate;
  }

  /**
   * A pluck: a release pulse whose width runs from a pick's edge to a fingertip (faster plucks snap
   * narrower), with the plucking point's comb when `position` and `period` are given.
   */
  pluck(velocity: number, o: PluckOptions = {}): void {
    const v = clamp01(velocity); const w = clamp01(o.width ?? 0.5);
    const ms = (0.08 + 1.6 * w) * (1.25 - 0.5 * v);
    const len = Math.max(2, Math.min(this.buf.length - 1, Math.round((ms * this.sampleRate) / 1000)));
    const pos = clamp01(o.position ?? 0); const period = Math.max(0, o.period ?? 0);
    const comb = pos > 0 && period > 0 ? Math.round(pos * period) : 0;
    this.begin();
    const area = v;
    for (let i = 0; i < len; i++) {
      const s = (area * 2 / len) * Math.pow(Math.sin((Math.PI * (i + 0.5)) / len), 2);
      this.add(i, s);
      if (comb > 0) this.add(i + comb, -s);
    }
    this.contact = len / this.sampleRate;
  }

  /** A band of seeded noise (breath at a tongued onset, a brush, a scrape), level by velocity². */
  noise(velocity: number, o: NoiseBurstOptions = {}): void {
    const v = clamp01(velocity);
    const len = Math.max(2, Math.min(this.buf.length - 1, Math.round(((o.ms ?? 20) * this.sampleRate) / 1000)));
    const bq = this.band; bq.set(this.sampleRate, (o.hz ?? 2000) * (0.8 + 0.4 * v), o.q ?? 0.7);
    let s = mix32((o.seed ?? 1) >>> 0) || 1;
    this.begin();
    for (let i = 0; i < len; i++) {
      s = xs(s);
      const env = Math.pow(Math.sin((Math.PI * (i + 0.5)) / len), 0.5) * Math.exp(-3 * i / len);
      this.add(i, v * v * env * bq.process(s / 2147483648 - 1));
    }
    this.contact = len / this.sampleRate;
  }

  next(): number {
    if (this.pos >= this.len) return 0;
    return this.buf[this.pos++]!;
  }

  clear(): void { this.buf.fill(0); this.len = 0; this.pos = 0; }
}

/** A plain RBJ band-pass (constant peak gain) for burst generation; `set` also clears it. */
class BandState {
  private b0 = 0; private b2 = 0; private a1 = 0; private a2 = 0; private z1 = 0; private z2 = 0;
  set(sr: number, hz: number, q: number): void {
    const w = (2 * Math.PI * Math.max(10, Math.min(hz, sr * 0.45))) / sr;
    const al = Math.sin(w) / (2 * Math.max(0.1, q));
    const a0 = 1 + al;
    this.b0 = al / a0; this.b2 = -al / a0; this.a1 = (-2 * Math.cos(w)) / a0; this.a2 = (1 - al) / a0;
    this.z1 = 0; this.z2 = 0;
  }
  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = -this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

/**
 * Stick-slip friction (a bow on a string, §8.3; also a finger on a drum or a wet rim): given the bow's
 * velocity and the string's velocity at the contact, returns the velocity the bow injects. While the
 * relative velocity is small the bow carries the string (stick); past the breakaway it slips. A smooth
 * hyperbolic table (after Smith and Cook), so it is never numerically unstable: the injection is
 * always smaller than the relative velocity.
 *
 * `pressure` 0–1: light pressure slips easily (airy, fragile harmonics), heavy pressure sticks longer
 * (dense; past 0.85 it turns rough). `rosin` 0–1 adds grip and the grain of the rosin (seeded).
 */
export class Friction {
  pressure = 0.5;
  rosin = 0.5;
  /** 0–1: how far the bow is carrying the string this sample (the table value). */
  stick = 0;
  private s: number;
  constructor(seed = 1) { this.s = mix32(seed >>> 0) || 1; }
  /** Restart the rosin grain from an event's seed (call at note-on, so the grain never depends on history). */
  reseed(seed: number): void { this.s = mix32(seed >>> 0) || 1; }

  process(bowVelocity: number, stringVelocity: number): number {
    const p = clamp01(this.pressure); const r = clamp01(this.rosin);
    if (!Number.isFinite(bowVelocity) || !Number.isFinite(stringVelocity)) return 0;
    let dv = bowVelocity - stringVelocity;
    // Rosin grain, and roughness when the pressure is excessive.
    this.s = xs(this.s);
    const grain = (this.s / 2147483648 - 1) * (0.004 + 0.02 * r + (p > 0.85 ? 0.25 * (p - 0.85) : 0)) * Math.abs(bowVelocity);
    dv += grain;
    const slope = 5 - 3.6 * p - 0.6 * r;
    let t = Math.pow(Math.abs(dv * slope) + 0.75, -4);
    t = t < 0.01 ? 0.01 : t > 0.98 ? 0.98 : t;
    this.stick = t;
    return dv * t;
  }
}

export interface MechanicalSound {
  /** Peak level. */
  readonly level: number;
  /** Band centre, Hz. */
  readonly hz: number;
  /** Band Q (default 1). */
  readonly q?: number;
  /** Decay to −60 dB, seconds. */
  readonly decay: number;
  /** A sharp contact click at the start, 0–1 of `level` (default 0). */
  readonly click?: number;
  /** A low thump under it (a key bottoming, a pedal), Hz; 0 for none. */
  readonly thumpHz?: number;
}

/**
 * Incidental physical sound (keys, dampers, valves, fingers on strings, the drummer's throne, §7.7):
 * each `trigger` starts one decaying band of seeded noise in a free slot. It only ever follows an event,
 * never loops, and each slot ends in exact zero, so an idle instrument stays silent.
 */
export class MechanicalNoise {
  private readonly lvl: Float64Array; private readonly k: Float64Array;
  private readonly clk: Float64Array; private readonly th: Float64Array; private readonly thInc: Float64Array; private readonly thPh: Float64Array;
  private readonly seed: Uint32Array;
  private readonly bands: Biquad[];
  private next0 = 0;

  constructor(readonly sampleRate: number, readonly slots = 8) {
    const n = Math.max(1, slots);
    this.lvl = new Float64Array(n); this.k = new Float64Array(n);
    this.clk = new Float64Array(n); this.th = new Float64Array(n); this.thInc = new Float64Array(n); this.thPh = new Float64Array(n);
    this.seed = new Uint32Array(n);
    this.bands = Array.from({ length: n }, () => new Biquad(sampleRate, 'bandpass', 1000, 1));
  }

  /** Start a sound. `seed` makes it this event's sound (use the variation seed): same seed, same noise. */
  trigger(s: MechanicalSound, seed = 1): void {
    if (!(s.level > 0) || !Number.isFinite(s.level)) return;
    // Take the quietest slot.
    let i = this.next0; let q = Infinity;
    for (let j = 0; j < this.lvl.length; j++) if (this.lvl[j]! + this.th[j]! < q) { q = this.lvl[j]! + this.th[j]!; i = j; }
    this.next0 = (i + 1) % this.lvl.length;
    const sr = this.sampleRate;
    this.lvl[i] = s.level;
    this.k[i] = Math.pow(10, -3 / (Math.max(0.002, s.decay) * sr));
    this.clk[i] = s.level * clamp01(s.click ?? 0);
    const tHz = s.thumpHz ?? 0;
    this.th[i] = tHz > 0 ? s.level * 0.8 : 0;
    this.thInc[i] = tHz > 0 ? (2 * Math.PI * tHz) / sr : 0; this.thPh[i] = 0;
    this.seed[i] = mix32(seed >>> 0) || 1;
    this.bands[i]!.reset();
    this.bands[i]!.set('bandpass', Math.max(20, Math.min(s.hz, sr * 0.45)), Math.max(0.2, s.q ?? 1));
  }

  next(): number {
    let y = 0;
    for (let i = 0; i < this.lvl.length; i++) {
      const l = this.lvl[i]!; const t = this.th[i]!;
      if (l === 0 && t === 0) continue;
      let v = 0;
      if (l > 0) {
        const s = xs(this.seed[i]!); this.seed[i] = s;
        v = this.bands[i]!.process((s / 2147483648 - 1) * l);
        const c = this.clk[i]!;
        if (c !== 0) { v += c; this.clk[i] = c * -0.45; if (Math.abs(this.clk[i]!) < 1e-6) this.clk[i] = 0; }
        const nl = l * this.k[i]!;
        this.lvl[i] = nl < 1e-7 ? 0 : nl;
        if (this.lvl[i] === 0) { this.clk[i] = 0; this.bands[i]!.reset(); }
      }
      if (t > 0) {
        v += Math.sin(this.thPh[i]!) * t; this.thPh[i] = this.thPh[i]! + this.thInc[i]!;
        const nt = t * this.k[i]! * 0.9995;
        this.th[i] = nt < 1e-7 ? 0 : nt;
      }
      y += v;
    }
    return y;
  }

  get active(): boolean { for (let i = 0; i < this.lvl.length; i++) if (this.lvl[i] !== 0 || this.th[i] !== 0) return true; return false; }
  clear(): void { this.lvl.fill(0); this.th.fill(0); this.clk.fill(0); for (const b of this.bands) b.reset(); }
}

function clamp01(x: number): number { return Number.isFinite(x) ? (x < 0 ? 0 : x > 1 ? 1 : x) : 0; }
