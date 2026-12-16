/**
 * Resonators (LI-001 §4.3): travelling waves (`Waveguide`, with `Dispersion` for stiffness and a
 * frequency-dependent loss filter), independently damped modes (`ModalBank`), the shared body
 * (`BodyResonator`) and energy-bounded coupling between them (`CouplingMatrix`, §16.3).
 *
 * All of them are linear, lossy and passive: retuning or re-exciting one keeps the energy already in it
 * (a second strike adds to the vibration, it never restarts it, §3.4), and each settles to exact zero
 * once its energy falls below about −160 dBFS, so an idle instrument is truly silent and costs nothing.
 * Per-sample methods allocate nothing.
 */
import type { AcousticIdentity } from './identity.ts';

const TAU = 2 * Math.PI;
/** Below this every resonator snaps to zero (−160 dBFS). */
export const SILENCE = 1e-8;

/** Phase delay (samples) of the first-order allpass (a + z⁻¹)/(1 + a z⁻¹) at ω (radians/sample). */
export function allpassDelay(a: number, w: number): number {
  const s = Math.sin(w); const c = Math.cos(w);
  return -(Math.atan2(-s, a + c) - Math.atan2(-a * s, 1 + a * c)) / w;
}

/** Phase delay (samples) of the one-pole loss filter g(1+b)/(1 + b z⁻¹) at ω. */
export function lossDelay(b: number, w: number): number { return -Math.atan2(b * Math.sin(w), 1 + b * Math.cos(w)) / w; }

const lossMag = (b: number, w: number): number => (1 + b) / Math.sqrt(1 + 2 * b * Math.cos(w) + b * b);

/**
 * A one-pole loss filter y = g(1+b)·x − b·y₁ that keeps `g1` per pass at ω₁ and `g2` (≤ g1) at ω₂:
 * high partials die faster than low ones (§4.3 Material). Always passive: g(1+b)/(1−|b|)… ≤ g1 < 1.
 */
export function designLoss(g1: number, g2: number, w1: number, w2: number): { g: number; b: number } {
  g1 = Math.min(0.999999, Math.max(0, g1));
  const want = Math.min(1, Math.max(1e-6, g2 / Math.max(1e-12, g1)));
  let lo = -0.999; let hi = 0;
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    if (lossMag(mid, w2) / lossMag(mid, w1) > want) hi = mid; else lo = mid;
  }
  const b = (lo + hi) / 2;
  return { g: Math.min(0.999999, g1 / lossMag(b, w1)), b };
}

/** Frequency of partial k of a stiff string with first partial f1 and inharmonicity B. */
export const stiffPartial = (f1: number, B: number, k: number): number => k * f1 * Math.sqrt((1 + B * k * k) / (1 + B));

/** Allpass sections a string at f1 gets by default: many in the bass, few at the top. */
export const dispersionSections = (f1: number): number => (f1 < 45 ? 16 : f1 < 70 ? 12 : f1 < 110 ? 10 : f1 < 300 ? 8 : f1 < 600 ? 6 : f1 < 1200 ? 4 : f1 < 2400 ? 2 : 1);

/**
 * Frequency-dependent propagation: `m` identical first-order allpasses, which delay low frequencies more
 * than high ones, so a waveguide's partials go sharp the way a stiff string's do (fₖ = k·f₁·√((1+Bk²)/(1+B))).
 * Lossless, so it never adds or removes energy.
 */
export class Dispersion {
  a = 0;
  m = 0;
  private readonly z: Float64Array;
  constructor(readonly maxSections = 16) { this.z = new Float64Array(Math.max(1, maxSections)); }

  /** Least-squares fit of `m` sections to stiffness B at f1 (partials 2–18 below 8 kHz), loss filter `lossB` included. */
  static fit(f1: number, B: number, sampleRate: number, m: number, lossB = 0): { a: number; m: number } {
    if (!(m > 0) || !(B > 0) || !(f1 > 0)) return { a: 0, m: 0 };
    const sr = sampleRate;
    const w1 = (TAU * f1) / sr;
    let kMax = 1;
    for (let k = 2; k <= 18; k++) { const f = stiffPartial(f1, B, k); if (f > 0.42 * sr || f > 8000) break; kMax = k; }
    if (kMax < 2) return { a: 0, m: 0 };
    const err = (a: number): number => {
      const base = sr / f1 - m * allpassDelay(a, w1) - lossDelay(lossB, w1);
      let e = 0;
      for (let k = 2; k <= kMax; k++) {
        const fk = stiffPartial(f1, B, k); const wk = (TAU * fk) / sr; const want = (k * sr) / fk;
        const rel = (base + m * allpassDelay(a, wk) + lossDelay(lossB, wk) - want) / want;
        e += (rel * rel) / k;
      }
      return e;
    };
    let lo = -0.97; let hi = 0;
    const g = (Math.sqrt(5) - 1) / 2;
    let x1 = hi - g * (hi - lo); let x2 = lo + g * (hi - lo);
    let e1 = err(x1); let e2 = err(x2);
    for (let i = 0; i < 40; i++) {
      if (e1 < e2) { hi = x2; x2 = x1; e2 = e1; x1 = hi - g * (hi - lo); e1 = err(x1); }
      else { lo = x1; x1 = x2; e1 = e2; x2 = lo + g * (hi - lo); e2 = err(x2); }
    }
    const a = (lo + hi) / 2;
    // Leave room for at least three samples of plain delay.
    if (sr / f1 - m * allpassDelay(a, w1) < 4) return m > 1 ? Dispersion.fit(f1, B, sr, m - 1, lossB) : { a: 0, m: 0 };
    return { a, m };
  }

  set(a: number, m: number): void {
    this.a = Number.isFinite(a) ? Math.max(-0.999, Math.min(0.999, a)) : 0;
    this.m = Math.max(0, Math.min(this.z.length, Math.round(Number.isFinite(m) ? m : 0)));
  }
  /** Phase delay of the whole chain at ω, in samples. */
  delay(w: number): number { return this.m > 0 ? this.m * allpassDelay(this.a, w) : 0; }
  process(x: number): number {
    const a = this.a; const z = this.z;
    for (let i = 0; i < this.m; i++) { const y = a * x + z[i]!; z[i] = x - a * y; x = y; }
    return x;
  }
  reset(): void { this.z.fill(0); }
}

/**
 * A delay line read at a fractional delay with 4-point (third-order) Lagrange interpolation: smooth under
 * modulation (vibrato, glides) and passive. Read before you write: `read(d)` with d ≥ 2 returns the
 * sample written d samples before the next `write`.
 */
export class FractionalDelay {
  private readonly buf: Float64Array;
  private w = 0;
  constructor(maxSamples: number) { this.buf = new Float64Array(Math.max(8, Math.ceil(maxSamples) + 4)); }
  get capacity(): number { return this.buf.length - 4; }
  write(x: number): void { this.buf[this.w] = x; this.w = this.w + 1 >= this.buf.length ? 0 : this.w + 1; }
  read(d: number): number {
    const b = this.buf; const L = b.length;
    d = d < 2 ? 2 : d > L - 3 ? L - 3 : d;
    const n = Math.floor(d); const f = d - n;
    let i = this.w - n + 1; if (i < 0) i += L; // tap n-1
    const x0 = b[i]!; if (--i < 0) i += L;
    const x1 = b[i]!; if (--i < 0) i += L;
    const x2 = b[i]!; if (--i < 0) i += L;
    const x3 = b[i]!;
    const fm1 = f - 1; const fm2 = f - 2; const fp1 = f + 1;
    return -f * fm1 * fm2 / 6 * x0 + fp1 * fm1 * fm2 / 2 * x1 - fp1 * f * fm2 / 2 * x2 + fp1 * f * fm1 / 6 * x3;
  }
  clear(): void { this.buf.fill(0); this.w = 0; }
}

export interface WaveguideTuning {
  /** Fundamental, Hz. */
  readonly frequency: number;
  /** Decay to −60 dB at the fundamental, seconds (default 4). */
  readonly t60?: number;
  /** Decay at `highHz` (default: t60 / 8): how much faster the high partials die. */
  readonly t60High?: number;
  readonly highHz?: number;
  /** Stiffness B (0 for an ideal string or bore). */
  readonly inharmonicity?: number;
  /** Allpass sections for B (default by register). */
  readonly sections?: number;
  /**
   * Sign of one round trip: +1 for a string (fixed at both ends) or an open pipe, −1 for a pipe closed at
   * one end (a clarinet bore: odd harmonics, the loop runs twice per period). Default +1.
   */
  readonly reflection?: 1 | -1;
}

/**
 * A digital waveguide (Smith): a loop of delay, a loss filter and a dispersion chain, tuned so the
 * fundamental lands exactly on `frequency` (every filter's phase delay included). Strings, bores, tubes.
 *
 * Two ways to drive it:
 * - **At the end** (default): `process(x)` adds `x` into the loop and returns what leaves it. Reeds and
 *   lips sit here: read `peek()` (the reflected wave arriving now) before deciding what to inject.
 * - **At a contact point** (`setContact(β)`, 0 < β < 1, measured from the bridge): the loop is split
 *   into two rails like a real string with a bow, finger or hammer at β. `contactVelocity()` is the
 *   string's velocity there (what `Friction` needs) and `process(x)` injects `x` into both rails.
 *
 * Retuning (`tune`, `setFrequency`) keeps the energy in the loop, so glides and re-strikes ring on.
 */
export class Waveguide {
  private readonly line: FractionalDelay;
  private readonly neck: FractionalDelay;
  readonly dispersion: Dispersion;
  private g = 0.999; private b = 0; private lz = 0; private lossScale = 1;
  private sign = 1;
  private delay = 100;
  private filterDelay = 0;
  private beta = 0;
  private quiet = 0;
  private idle = true;
  // Contact mode: reads of this sample, cached between contactVelocity() and process().
  private read = false; private nutR = 0; private bridgeR = 0; private bridgeOut = 0; private endOut = 0; private refl = 0;
  /** Fundamental the loop is tuned to, Hz. */
  frequency = 0;
  /** The last output sample. */
  out = 0;

  constructor(readonly sampleRate: number, lowestHz = 20, maxSections = 16) {
    const len = Math.ceil(sampleRate / Math.max(1, lowestHz)) + 8;
    this.line = new FractionalDelay(len);
    this.neck = new FractionalDelay(len);
    this.dispersion = new Dispersion(maxSections);
    this.tune({ frequency: 220 });
  }

  /** Design the loop for `t`. Keeps what is ringing. */
  tune(t: WaveguideTuning): void {
    const sr = this.sampleRate;
    this.sign = t.reflection === -1 ? -1 : 1;
    const f = Math.max(1, Number.isFinite(t.frequency) ? t.frequency : 220);
    const loopHz = this.sign < 0 ? 2 * f : f; // a closed pipe's loop is half its period
    const target = sr / loopHz;
    const t60 = Math.max(0.005, Number.isFinite(t.t60) ? t.t60! : 4);
    const t60High = Math.min(t60, Math.max(0.002, Number.isFinite(t.t60High) ? t.t60High! : t60 / 8));
    const w1 = (TAU * loopHz) / sr;
    const wh = Math.max(w1 * 1.01, (TAU * Math.min(t.highHz ?? 4000, 0.45 * sr)) / sr);
    const pass = (s: number): number => Math.pow(10, (-3 * target) / (s * sr));
    const { g, b } = designLoss(pass(t60), pass(t60High), w1, wh);
    this.g = g; this.b = b;
    const B = this.sign > 0 && Number.isFinite(t.inharmonicity) ? Math.max(0, t.inharmonicity!) : 0;
    const d = B > 0 ? Dispersion.fit(loopHz, B, sr, Math.min(this.dispersion.maxSections, t.sections ?? dispersionSections(loopHz)), b) : { a: 0, m: 0 };
    this.dispersion.set(d.a, d.m);
    this.filterDelay = this.dispersion.delay(w1) + lossDelay(b, w1);
    this.frequency = f;
    this.setDelay(target - this.filterDelay);
  }

  /** Fast retune for vibrato and glides: moves the delay only (loss and dispersion stay as designed). */
  setFrequency(hz: number): void {
    if (!(hz > 0)) return;
    this.frequency = hz;
    this.setDelay(this.sampleRate / (this.sign < 0 ? 2 * hz : hz) - this.filterDelay);
  }

  private setDelay(d: number): void {
    this.delay = Math.max(2, Math.min(this.line.capacity - 2, d));
  }

  /** Extra damping, 0 (as tuned) … 1 (heavily damped: a damper, a palm mute). Smooth enough to automate. */
  setDamping(amount: number): void {
    const a = Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : 0;
    this.lossScale = 1 - 0.25 * a * a - 0.05 * a;
  }

  /** Split the loop at β (0 off, else 0.02–0.98 from the bridge) for bowing, plucking or striking at a point. */
  setContact(beta: number): void {
    const b = Number.isFinite(beta) ? beta : 0;
    this.beta = b <= 0 ? 0 : Math.max(0.02, Math.min(0.98, b));
  }

  /** Loop gain ceiling (small-gain bound for `CouplingMatrix`): 1 / (1 − g). */
  peakGain(): number { return 1 / Math.max(1e-6, 1 - this.g * this.lossScale); }

  /**
   * End mode: the wave arriving back at the driven end now, after the far end's reflection and the
   * losses (what a reed or a pair of lips pushes against). `process(x)` then sends `peek() + x` back in.
   */
  peek(): number {
    if (this.beta !== 0) return this.contactVelocity();
    this.endReads();
    return this.refl;
  }

  private endReads(): void {
    if (this.read) return;
    const y = this.line.read(this.delay);
    this.endOut = y;
    this.refl = this.sign * this.loss(this.dispersion.process(y));
    this.read = true;
  }

  private loss(x: number): number {
    const g = this.g * this.lossScale;
    const y = g * (1 + this.b) * x - this.b * this.lz;
    return (this.lz = Math.abs(y) < 1e-30 ? 0 : y);
  }

  private contactReads(): void {
    if (this.read) return;
    const dB = Math.max(2, this.delay * this.beta);
    const dN = Math.max(2, this.delay - dB);
    this.bridgeOut = this.line.read(dB);
    this.bridgeR = -this.loss(this.dispersion.process(this.bridgeOut));
    this.nutR = -this.neck.read(dN);
    this.read = true;
  }

  /** Velocity of the string at the contact point (contact mode), before this sample's `process`. */
  contactVelocity(): number {
    if (this.beta === 0) return this.peek();
    this.contactReads();
    return this.nutR + this.bridgeR;
  }

  /** One sample: inject `x`, return the wave leaving the loop (at the bridge in contact mode). */
  process(x: number): number {
    if (!Number.isFinite(x)) x = 0;
    if (this.idle && x === 0) { this.read = false; return (this.out = 0); }
    this.idle = false;
    let y: number;
    if (this.beta === 0) {
      this.endReads();
      this.read = false;
      y = this.endOut;
      this.line.write(this.refl + x);
    } else {
      this.contactReads();
      this.read = false;
      this.line.write(this.nutR + x);
      this.neck.write(this.bridgeR + x);
      y = this.bridgeOut;
    }
    if (Math.abs(y) < SILENCE && Math.abs(x) < SILENCE) {
      if (++this.quiet > this.delay + 16) this.clear();
    } else this.quiet = 0;
    return (this.out = y);
  }

  /** Silence now (panic). */
  clear(): void {
    this.line.clear(); this.neck.clear(); this.dispersion.reset();
    this.lz = 0; this.quiet = 0; this.idle = true; this.read = false; this.out = 0;
  }
  get active(): boolean { return !this.idle; }
}

export interface Mode {
  /** Hz. */
  readonly frequency: number;
  /** Decay to −60 dB, seconds. */
  readonly t60: number;
  /** Output weight (how much this mode is heard). */
  readonly gain: number;
}

/**
 * A bank of independently damped modes (§4.3): plates, bars, membranes, bells, bodies. Each mode is a
 * complex one-pole (a damped phasor), so its frequency and damping can change while it rings without a
 * click or a jump in energy, and a new strike adds to the motion already there (two strikes in
 * opposite phase can even cancel, as on a real drum).
 *
 * `drive[k]` is how strongly an excitation reaches mode k (the strike position's mode shape);
 * `gain[k]` is how strongly it is heard (the pickup or radiation). `active` limits how many modes are
 * computed (QUALITY): order modes by importance so a prefix is the best reduced set.
 */
export class ModalBank {
  readonly size: number;
  private readonly re: Float64Array; private readonly im: Float64Array;
  private readonly cr: Float64Array; private readonly ci: Float64Array;
  private readonly gain: Float64Array; private readonly drv: Float64Array;
  private readonly hz: Float64Array; private readonly t60: Float64Array;
  private n: number;
  private idle = true;
  private tick = 0;
  out = 0;

  constructor(readonly sampleRate: number, maxModes: number) {
    this.size = Math.max(1, Math.floor(maxModes));
    const m = this.size;
    this.re = new Float64Array(m); this.im = new Float64Array(m);
    this.cr = new Float64Array(m); this.ci = new Float64Array(m);
    this.gain = new Float64Array(m); this.drv = new Float64Array(m).fill(1);
    this.hz = new Float64Array(m); this.t60 = new Float64Array(m);
    this.n = m;
  }

  /** Set mode k (keeps its motion). Modes at or above 0.48·sampleRate are silenced. */
  setMode(k: number, frequency: number, t60: number, gain: number): void {
    if (k < 0 || k >= this.size) return;
    const f = Number.isFinite(frequency) ? frequency : 0;
    const t = Math.max(1e-3, Math.min(600, Number.isFinite(t60) ? t60 : 1));
    this.hz[k] = f; this.t60[k] = t;
    if (f <= 0 || f >= 0.48 * this.sampleRate) { this.cr[k] = 0; this.ci[k] = 0; this.gain[k] = 0; this.re[k] = 0; this.im[k] = 0; return; }
    const r = Math.pow(10, -3 / (t * this.sampleRate));
    const w = (TAU * f) / this.sampleRate;
    this.cr[k] = r * Math.cos(w); this.ci[k] = r * Math.sin(w);
    this.gain[k] = Number.isFinite(gain) ? gain : 0;
  }

  /** Set the first `modes.length` modes. */
  setModes(modes: readonly Mode[]): void { for (let k = 0; k < modes.length && k < this.size; k++) this.setMode(k, modes[k]!.frequency, modes[k]!.t60, modes[k]!.gain); }

  /** How strongly excitation reaches mode k (the mode shape at the strike point), any sign. */
  setDrive(k: number, weight: number): void { if (k >= 0 && k < this.size) this.drv[k] = Number.isFinite(weight) ? weight : 0; }

  /** Scale every mode's decay (a hand on the head, a mute): t60·factor, keeping the motion. */
  damp(factor: number): void {
    const f = Math.max(1e-3, Math.min(1e3, Number.isFinite(factor) ? factor : 1));
    for (let k = 0; k < this.size; k++) {
      if (this.cr[k] === 0 && this.ci[k] === 0) continue;
      const t = Math.max(1e-3, Math.min(600, this.t60[k]! * f));
      const r = Math.pow(10, -3 / (t * this.sampleRate)); const w = (TAU * this.hz[k]!) / this.sampleRate;
      this.cr[k] = r * Math.cos(w); this.ci[k] = r * Math.sin(w);
    }
  }

  /** Compute only the first n modes (QUALITY). The rest stop at once. */
  set active(n: number) {
    const m = Math.max(0, Math.min(this.size, Math.floor(n)));
    for (let k = m; k < this.size; k++) { this.re[k] = 0; this.im[k] = 0; }
    this.n = m;
  }
  get active(): number { return this.n; }

  /** An instantaneous strike of `amount` (an impulse through `drive`), added to what is ringing. */
  strike(amount: number): void {
    if (!Number.isFinite(amount) || amount === 0) return;
    for (let k = 0; k < this.n; k++) this.re[k] = this.re[k]! + amount * this.drv[k]!;
    this.idle = false;
  }

  /** Small-gain bound for `CouplingMatrix`: Σ |gain·drive| / (1 − r). */
  peakGain(): number {
    let s = 0;
    for (let k = 0; k < this.n; k++) { const r = Math.hypot(this.cr[k]!, this.ci[k]!); if (r > 0) s += Math.abs(this.gain[k]! * this.drv[k]!) / Math.max(1e-9, 1 - r); }
    return s;
  }

  /** Total energy in the modes (Σ |state|², weighted by gain²). */
  energy(): number {
    let e = 0;
    for (let k = 0; k < this.n; k++) e += (this.re[k]! * this.re[k]! + this.im[k]! * this.im[k]!) * this.gain[k]! * this.gain[k]!;
    return e;
  }

  /** One sample: drive every mode with `x`, return the sum heard. */
  process(x: number): number {
    if (!Number.isFinite(x)) x = 0;
    if (this.idle && x === 0) return (this.out = 0);
    this.idle = false;
    const re = this.re; const im = this.im; const cr = this.cr; const ci = this.ci; const g = this.gain; const dv = this.drv;
    let y = 0;
    for (let k = 0; k < this.n; k++) {
      const a = re[k]!; const b = im[k]!;
      const nr = cr[k]! * a - ci[k]! * b + x * dv[k]!;
      im[k] = ci[k]! * a + cr[k]! * b;
      re[k] = nr;
      y += g[k]! * nr;
    }
    // Every 64 samples (an absolute count, so block size never matters): settle to exact zero when quiet.
    if (++this.tick >= 64) {
      this.tick = 0;
      if (x === 0) {
        let peak = 0;
        for (let k = 0; k < this.n; k++) { const v = Math.abs(re[k]!) + Math.abs(im[k]!); if (v > peak) peak = v; }
        if (peak < SILENCE) this.clear();
      }
    }
    return (this.out = y);
  }

  clear(): void { this.re.fill(0); this.im.fill(0); this.idle = true; this.out = 0; this.tick = 0; }
  get ringing(): boolean { return !this.idle; }
}

export interface BodyMode { readonly hz: number; readonly t60: number; readonly gain: number }
export interface BodyOptions {
  /** The body's main resonances (air cavity, top plate, back…). */
  readonly modes: readonly BodyMode[];
  /** This instrument's own body: modes move by `detune` (fraction, e.g. 0.03) and gains by ±`spread` dB. */
  readonly identity?: AcousticIdentity;
  readonly detune?: number;
  readonly spread?: number;
  /** Dense, diffuse response of the wood above the modes (a small FDN): size in ms, t60 in s, 0–1 damping, level. */
  readonly diffuse?: { readonly ms: number; readonly t60: number; readonly damping?: number; readonly level: number };
}

/**
 * The shared instrument-body response (§4.3): a few strong, identity-specific modes plus a short dense
 * diffuse tail. `process(x)` returns the body's contribution only; mix it with the direct sound
 * (that balance is the BODY macro, §5.1).
 */
export class BodyResonator {
  readonly modes: ModalBank;
  private readonly lines: Float64Array[];
  private readonly lens = new Int32Array(4);
  private readonly pos = new Int32Array(4);
  private readonly lp = new Float64Array(4);
  private readonly fb = new Float64Array(4);
  private damping = 0.3;
  private level = 0;
  private quiet = 0;
  private idle = true;

  constructor(readonly sampleRate: number, maxModes = 24, maxDiffuseMs = 40) {
    this.modes = new ModalBank(sampleRate, maxModes);
    this.lines = [0, 1, 2, 3].map(() => new Float64Array(Math.ceil((maxDiffuseMs * 2.2 * sampleRate) / 1000) + 4));
  }

  configure(o: BodyOptions): void {
    const id = o.identity; const det = o.detune ?? 0.02; const spr = o.spread ?? 1.5;
    this.modes.active = Math.min(this.modes.size, o.modes.length);
    for (let k = 0; k < o.modes.length && k < this.modes.size; k++) {
      const m = o.modes[k]!;
      const hz = m.hz * (id ? 1 + id.spread('body-hz', k, det) : 1);
      const gain = m.gain * (id ? Math.pow(10, id.spread('body-gain', k, spr) / 20) : 1);
      const t60 = m.t60 * (id ? 1 + id.spread('body-t60', k, 0.15) : 1);
      this.modes.setMode(k, hz, t60, gain);
    }
    const d = o.diffuse;
    this.level = d ? Math.max(0, d.level) : 0;
    if (d) {
      const ratios = [1, 1.37, 1.71, 2.13];
      const cap = this.lines[0]!.length - 2;
      for (let i = 0; i < 4; i++) {
        const len = Math.max(4, Math.min(cap, Math.round((d.ms * ratios[i]! * this.sampleRate) / 1000)));
        this.lens[i] = len;
        this.fb[i] = Math.pow(10, (-3 * len) / (Math.max(0.01, d.t60) * this.sampleRate));
      }
      this.damping = Math.max(0, Math.min(0.95, d.damping ?? 0.3));
    }
  }

  process(x: number): number {
    if (!Number.isFinite(x)) x = 0;
    let y = this.modes.process(x);
    if (this.level > 0 && (!this.idle || x !== 0)) {
      this.idle = false;
      let sum = 0;
      const v = this.lp;
      for (let i = 0; i < 4; i++) {
        const b = this.lines[i]!; let p = this.pos[i]! - this.lens[i]!; if (p < 0) p += b.length;
        const l = v[i]! + (b[p]! - v[i]!) * (1 - this.damping);
        v[i] = l * this.fb[i]!;
        sum += v[i]!;
      }
      const h = 0.5 * sum; // Householder 4×4: I − ½·11ᵀ
      let peak = 0;
      for (let i = 0; i < 4; i++) {
        const b = this.lines[i]!; const p = this.pos[i]!;
        const w = v[i]! - h + x * 0.5;
        b[p] = w; if (Math.abs(w) > peak) peak = Math.abs(w);
        this.pos[i] = p + 1 >= b.length ? 0 : p + 1;
      }
      y += sum * 0.5 * this.level;
      if (peak < SILENCE && x === 0) { if (++this.quiet > this.lines[0]!.length) this.clearDiffuse(); } else this.quiet = 0;
    }
    return y;
  }

  private clearDiffuse(): void { for (const b of this.lines) b.fill(0); this.lp.fill(0); this.idle = true; this.quiet = 0; }
  clear(): void { this.modes.clear(); this.clearDiffuse(); }
}

/**
 * Controlled energy transfer between N resonators (sympathetic strings, a bridge, a snare's wires,
 * §4.3), with the energy bound of §16.3 enforced structurally: each call to `apply` feeds resonator i
 * Σⱼ Cᵢⱼ·yⱼ (last sample's outputs), and the matrix is scaled whenever it is set so that
 * ‖C‖ · peakGain ≤ bound < 1 (small-gain theorem; ‖C‖ is the Frobenius norm, an upper bound on the
 * spectral norm). Pass the largest `peakGain()` of the resonators it couples (`Waveguide.peakGain`,
 * `ModalBank.peakGain`): no setting can then make the network grow without bound.
 */
export class CouplingMatrix {
  readonly size: number;
  private readonly want: Float64Array;
  private readonly c: Float64Array;
  private bound: number;
  private gain = 1;
  /** Frobenius norm of the matrix in use. */
  norm = 0;

  constructor(size: number, opts: { bound?: number; peakGain?: number } = {}) {
    this.size = Math.max(1, Math.floor(size));
    this.want = new Float64Array(this.size * this.size);
    this.c = new Float64Array(this.size * this.size);
    this.bound = Math.max(0, Math.min(0.99, opts.bound ?? 0.9));
    this.gain = Math.max(1, opts.peakGain ?? 1);
  }

  /** Ask for coupling i ← j (non-finite is 0). The matrix in use may be scaled down to keep the bound. */
  set(i: number, j: number, amount: number): void {
    if (i < 0 || j < 0 || i >= this.size || j >= this.size) return;
    this.want[i * this.size + j] = Number.isFinite(amount) ? amount : 0;
    this.update();
  }
  /** The coupling in use (after any scaling). */
  get(i: number, j: number): number { return this.c[i * this.size + j] ?? 0; }

  /** The largest peak gain of the coupled resonators; the matrix rescales to keep ‖C‖·gain ≤ bound. */
  setPeakGain(g: number): void { this.gain = Math.max(1, Number.isFinite(g) ? g : 1); this.update(); }

  private update(): void {
    let s = 0;
    for (let k = 0; k < this.want.length; k++) s += this.want[k]! * this.want[k]!;
    const n = Math.sqrt(s);
    const limit = this.bound / this.gain;
    const scale = n > limit ? limit / n : 1;
    for (let k = 0; k < this.want.length; k++) this.c[k] = this.want[k]! * scale;
    this.norm = n * scale;
  }

  /** into[i] = Σⱼ C[i][j] · outputs[j]. */
  apply(outputs: ArrayLike<number>, into: Float64Array): void {
    const n = this.size; const c = this.c;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 0; j < n; j++) s += c[i * n + j]! * (outputs[j] ?? 0);
      into[i] = Number.isFinite(s) ? s : 0;
    }
  }
}
