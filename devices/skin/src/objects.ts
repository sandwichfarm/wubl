/**
 * The smaller acoustic objects: particle percussion (§11.10), brushes (§11.7), hand claps, and wooden
 * bars and blocks. Each is silent until an event moves it and ends in exact zero.
 */
import { AcousticIdentity, Exciter, ModalBank } from '@wubl/device';
import { Reso, Rng, TAU, clamp01, valueNoise } from './dsp.ts';

/**
 * A shaker (or a tambourine's jingles): particles inside a container moved by a hand. A reduced,
 * statistical model (after Cook's PhISEM) that keeps the physical chain: the hand accelerates the
 * container, the particle mass lags behind it, reaches the wall late and hits it (the accent, delayed
 * after the hand starts moving), bounces, and the agitation it leaves decays into collisions, each one
 * a tiny impulse through the container's resonances. A movement and its return differ (the mass is
 * on the other side, the container is not symmetric); the particles' motion carries into the next one.
 */
export interface ParticleConfig {
  /** Number of grains, relative 0–1. */
  readonly grains: number;
  /** Grain size/mass 0 sand … 1 large seeds or beads. */
  readonly size: number;
  /** Container 0 gourd/seed pod (soft, low) … 1 metal tube (bright, ringing). */
  readonly shell: number;
  /** Jingles: metallic resonances instead of a container. */
  readonly jingle?: boolean;
}

export class Particles {
  // Hand movement.
  private moving = false; private mT = 0; private mLen = 1; private mAmp = 0; private mDir = 1;
  // The particle mass relative to the container (position, velocity) and its agitation.
  private x = 0; private v = 0; private agit = 0;
  private density = 0.5; private restitution = 0.3; private grainDecay = 0.999; private massLag = 0.004;
  private readonly rng = new Rng();
  private readonly res: Reso[];
  private readonly gains = new Float64Array(4);
  private nres = 3;
  private quietN = 0;
  private jingle = false;
  private readonly bank: ModalBank;
  private ring = false;
  out = 0;

  constructor(readonly sampleRate: number, private readonly identity: () => AcousticIdentity, readonly name: string) {
    this.res = [0, 1, 2, 3].map(() => new Reso(sampleRate));
    this.bank = new ModalBank(sampleRate, 8);
  }

  get active(): boolean { return this.moving || this.agit > 0 || this.v !== 0 || !this.res[0]!.quiet || this.bank.ringing; }

  configure(c: ParticleConfig): void {
    const id = this.identity();
    this.jingle = !!c.jingle;
    this.density = 0.15 + 0.85 * clamp01(c.grains);
    // Heavier grains keep their momentum longer and bounce less.
    const size = clamp01(c.size);
    this.grainDecay = Math.pow(10, -3 / ((0.05 + 0.12 * size) * this.sampleRate));
    this.restitution = 0.45 - 0.25 * size;
    this.massLag = 0.0025 + 0.004 * size;
    if (this.jingle) {
      // Pairs of thin brass discs: high, inharmonic, short.
      const base = [5400, 7100, 8650, 10400, 12300, 3900, 14200, 6200];
      for (let k = 0; k < 8; k++) this.bank.setMode(k, base[k]! * (1 + id.spread(`${this.name}-j`, k, 0.04)), 0.08 + 0.18 * id.unit(`${this.name}-jt`, k), 0.6 + 0.4 * id.unit(`${this.name}-jg`, k));
      this.bank.active = 8; this.ring = true;
      this.nres = 1; this.res[0]!.set(3000, 0.8); this.gains[0] = 0.3;
    } else {
      this.ring = false; this.bank.active = 0;
      const sh = clamp01(c.shell);
      const f = (1200 + 2600 * sh) * (1 + id.spread(`${this.name}-f`, 0, 0.05)) * (1.3 - 0.5 * size);
      this.res[0]!.set(f, 2 + 6 * sh); this.res[1]!.set(f * (1.83 + 0.3 * sh), 3 + 8 * sh); this.res[2]!.set(f * 3.1, 2.5);
      this.gains[0] = 1; this.gains[1] = 0.6; this.gains[2] = 0.35 + 0.3 * (1 - size);
      this.nres = 3;
    }
  }

  /**
   * A hand movement lasting `seconds`, `amount` 0–1 hard, `dir` ±1 (forward/back). The movement adds to
   * whatever the particles are doing already.
   */
  move(amount: number, seconds: number, dir: number, seed: number): void {
    this.moving = true; this.mT = 0; this.mLen = Math.max(8, Math.round(seconds * this.sampleRate));
    this.mAmp = clamp01(amount); this.mDir = dir < 0 ? -1 : 1;
    this.rng.seed(seed);
  }

  /** A blow to the container (a tambourine struck): the jingles jump. */
  hit(amount: number, seed: number): void {
    this.agit += 0.05 * clamp01(amount) * clamp01(amount);
    this.v += 0.004 * clamp01(amount) * (this.v >= 0 ? -1 : 1);
    this.rng.seed(seed);
  }

  process(): number {
    // Hand acceleration over the movement: a smooth push then a stop (a full sine period).
    let a = 0;
    if (this.moving) {
      const ph = this.mT / this.mLen;
      a = this.mDir * this.mAmp * Math.sin(TAU * ph) * (0.002 / Math.max(0.03, this.mLen / this.sampleRate));
      if (++this.mT >= this.mLen) this.moving = false;
      // Grains shuffle against each other while the container moves.
      this.agit += Math.abs(a) * 0.02 * this.density;
    }
    // The mass lags the container: in its frame it feels −a, with a little friction.
    if (this.moving || this.v !== 0 || this.x !== 0) {
      this.v += -a - this.v * this.massLag * 0.02;
      this.x += this.v * 60;
      if (this.x > 1 || this.x < -1) {
        // The wall: the impact is the accent.
        const imp = this.v * this.v * 4e3;
        this.agit += imp * this.density;
        this.x = this.x > 1 ? 1 : -1;
        this.v = -this.v * this.restitution;
      }
      if (!this.moving && Math.abs(this.v) < 1e-7) { this.v = 0; if (Math.abs(this.x) < 1 && this.agit === 0) this.x = 0; }
    }
    let y = 0;
    let impulse = 0;
    if (this.agit > 0) {
      // Collisions: more agitation and more grains, more of them; each a small random impulse.
      const p = Math.min(0.9, this.agit * this.density * 900);
      if (this.rng.unit() < p) impulse = this.rng.bipolar() * Math.sqrt(this.agit) * 3;
      this.agit *= this.grainDecay;
      if (this.agit < 1e-9) this.agit = 0;
      this.quietN = 0;
    }
    if (impulse !== 0 || !this.res[0]!.quiet) {
      for (let i = 0; i < this.nres; i++) y += this.gains[i]! * this.res[i]!.process(impulse);
      if (impulse === 0 && this.agit === 0 && ++this.quietN > 64) { for (const r of this.res) r.settle(); this.quietN = 0; }
    }
    if (this.ring) y += this.bank.process(impulse * 0.01);
    return (this.out = y);
  }

  clear(): void {
    this.moving = false; this.x = 0; this.v = 0; this.agit = 0; for (const r of this.res) r.reset(); this.bank.clear(); this.out = 0;
  }
}

/**
 * Brushes (§11.7): many wire bristles, not a soft stick. A tap lands as a spray of small contacts spread
 * over a few milliseconds (the bristles fan out and arrive at different times) followed by a short
 * slide; a sweep is continuous friction whose level follows pressure and speed and whose colour turns
 * with the direction the bristles are dragged relative to the handle, along a path over the head.
 * `drive` feeds the drum head (the brush moves the membrane, and the snare wires answer); `direct` is
 * the friction itself, heard close up.
 */
export class Brush {
  // Tap: up to 32 bristle contacts.
  private readonly tAt = new Int32Array(32); private readonly tAmp = new Float64Array(32); private tN = 0; private tI = 0; private tClock = 0;
  private slide = 0; private slideK = 0;
  // Sweep.
  private sweeping = false; private sT = 0; private sPeriod = 1; private sDir = 1; private sPress = 0; private sSeed = 0; private sPath = 0;
  private sLevel = 0; private sFade = 0;
  private roughness = 0.5; private spreadAmt = 0.5;
  private readonly rng = new Rng();
  private readonly lp1: Reso; private readonly lp2: Reso;
  private quietN = 0;
  drive = 0; direct = 0;
  constructor(readonly sampleRate: number) { this.lp1 = new Reso(sampleRate); this.lp2 = new Reso(sampleRate); }

  get active(): boolean { return this.tI < this.tN || this.slide > 0 || this.sweeping || this.sLevel > 0 || !this.lp1.quiet; }

  configure(spread: number, surface: number): void {
    this.spreadAmt = clamp01(spread); this.roughness = clamp01(surface);
    this.lp1.set(2200 + 2600 * this.roughness, 0.9); this.lp2.set(6000 + 3000 * this.roughness, 1.3);
    this.slideK = Math.pow(10, -3 / ((0.025 + 0.05 * this.spreadAmt) * this.sampleRate));
  }

  /** A brush tap: `energy` 0–1, contact spread by the brush's fan. */
  tap(energy: number, seed: number): void {
    this.rng.seed(seed);
    const e = clamp01(energy);
    const n = Math.max(4, Math.min(32, Math.round(8 + 22 * this.spreadAmt * (0.5 + 0.5 * e))));
    const spanMs = 1.5 + 7 * this.spreadAmt * (1.2 - 0.6 * e);
    // Arrival times: the fan lands centre-first, roughly normal, sorted.
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      this.tAt[i] = Math.round(((u * u * 0.7 + 0.3 * u) * spanMs * this.sampleRate) / 1000 + this.rng.unit() * 8);
      this.tAmp[i] = (e / n) * (0.5 + this.rng.unit()) * (i === 0 ? 3 : 1);
    }
    for (let i = 1; i < n; i++) { // insertion sort (n ≤ 32, at note time)
      const t = this.tAt[i]!; const a = this.tAmp[i]!; let j = i - 1;
      while (j >= 0 && this.tAt[j]! > t) { this.tAt[j + 1] = this.tAt[j]!; this.tAmp[j + 1] = this.tAmp[j]!; j--; }
      this.tAt[j + 1] = t; this.tAmp[j + 1] = a;
    }
    this.tAt[0] = 0; // the first bristle lands on the note
    this.tN = n; this.tI = 0; this.tClock = 0;
    this.slide = Math.max(this.slide, 0.05 * e * (0.5 + this.spreadAmt));
  }

  /**
   * Start a continuous sweep: pressure 0–1, one turn every `period` seconds, direction ±1, path 0 circle,
   * 1 circle counter-clockwise, 2 arc (back and forth), 3 straight strokes.
   */
  sweep(pressure: number, period: number, dir: number, path: number, seed: number): void {
    this.sweeping = true; this.sT = 0; this.sPeriod = Math.max(0.15, period) * this.sampleRate; this.sDir = dir < 0 ? -1 : 1;
    this.sPress = clamp01(pressure); this.sSeed = seed >>> 0; this.sPath = path; this.rng.seed(seed);
    this.tap(0.25 * this.sPress, seed ^ 0x55); // the brush lands
  }
  /** Lift the brush off the head. */
  lift(): void { if (this.sweeping) { this.sweeping = false; this.sFade = 1; } }
  get isSweeping(): boolean { return this.sweeping; }

  process(): void {
    let d = 0;
    // Tap contacts: tiny raised spikes into the head.
    if (this.tI < this.tN) {
      while (this.tI < this.tN && this.tAt[this.tI]! <= this.tClock) { d += this.tAmp[this.tI]!; this.tI++; }
      this.tClock++;
    }
    let fr = 0;
    if (this.slide > 0) {
      fr += this.rng.bipolar() * this.slide;
      this.slide *= this.slideK; if (this.slide < 1e-7) this.slide = 0;
    }
    if (this.sweeping || this.sFade > 0) {
      // Where the brush is: angle along the path; its speed; the bristles' angle against the motion.
      const ph = this.sT / this.sPeriod;
      const ang = this.sPath === 2 ? Math.sin(TAU * ph) * 1.6 : this.sPath === 3 ? 0 : TAU * ph * (this.sPath === 1 ? -this.sDir : this.sDir);
      const speed = this.sPath === 2 ? Math.abs(Math.cos(TAU * ph)) : this.sPath === 3 ? Math.abs(Math.sin(Math.PI * ph * 2)) : 1;
      const wobble = 1 + 0.18 * valueNoise(this.sSeed, this.sT / (0.09 * this.sampleRate)) + 0.08 * valueNoise(this.sSeed ^ 0x77, this.sT / (0.013 * this.sampleRate));
      const along = 0.5 + 0.5 * Math.cos(ang - 0.6); // dragged (smooth) vs pushed (scratchy)
      const target = this.sweeping ? this.sPress * Math.pow(0.25 + 0.75 * speed, 0.8) * wobble : 0;
      this.sLevel += (target - this.sLevel) * (this.sweeping ? 0.002 : 0.0009);
      if (!this.sweeping && this.sLevel < 1e-6) { this.sLevel = 0; this.sFade = 0; }
      fr += this.rng.bipolar() * this.sLevel * (0.6 + 0.6 * along) * 0.08;
      this.sT++;
    }
    let y = 0;
    if (fr !== 0 || !this.lp1.quiet) {
      y = this.lp1.process(fr) + 0.5 * this.lp2.process(fr) * (0.5 + this.roughness);
      if (fr === 0 && ++this.quietN > 64) { this.lp1.settle(); this.lp2.settle(); this.quietN = 0; }
      else if (fr !== 0) this.quietN = 0;
    }
    this.drive = d + fr * 0.2;
    this.direct = y;
  }

  clear(): void { this.tN = 0; this.tI = 0; this.slide = 0; this.sweeping = false; this.sLevel = 0; this.sFade = 0; this.lp1.reset(); this.lp2.reset(); this.drive = 0; this.direct = 0; }
}

/**
 * Hand claps: palms meeting trap a little air (the cavity resonance of the cupped hands) and crack. A
 * harder clap is shorter and brighter. Several people clap a few milliseconds apart, each with their
 * own hands (from the identity).
 */
export class Claps {
  private readonly at = new Int32Array(6); private readonly amp = new Float64Array(6); private readonly who = new Int8Array(6);
  private n = 0; private i = 0; private clock = 0;
  private readonly cav: Reso[]; private readonly crack: Reso;
  private readonly env = new Float64Array(6); private readonly envK = new Float64Array(6);
  private readonly rng = new Rng();
  private people = 3;
  private quietN = 0;
  out = 0;
  constructor(readonly sampleRate: number, private readonly identity: () => AcousticIdentity) {
    this.cav = [0, 1, 2, 3, 4, 5].map(() => new Reso(sampleRate));
    this.crack = new Reso(sampleRate);
    this.crack.set(2800, 0.6);
  }
  get active(): boolean { return this.i < this.n || this.env.some((e) => e > 0) || !this.cav[0]!.quiet || !this.crack.quiet; }
  configure(people: number): void {
    const id = this.identity();
    this.people = Math.max(1, Math.min(6, Math.round(people)));
    for (let p = 0; p < 6; p++) this.cav[p]!.set(950 * (1 + id.spread('clap-hand', p, 0.18)), 3.5 + 2 * id.unit('clap-q', p));
  }
  clap(energy: number, seed: number): void {
    this.rng.seed(seed);
    const e = clamp01(energy);
    for (let p = 0; p < this.people; p++) {
      this.at[p] = p === 0 ? 0 : Math.round((p * (5 + 4 * this.rng.unit()) * this.sampleRate) / 1000);
      this.amp[p] = e * (p === 0 ? 1 : 0.55 + 0.4 * this.rng.unit());
      this.who[p] = p;
    }
    this.n = this.people; this.i = 0; this.clock = 0;
  }
  process(): number {
    while (this.i < this.n && this.at[this.i]! <= this.clock) {
      const p = this.who[this.i]!;
      this.env[p] = this.amp[this.i]!;
      // A hard clap is a shorter, sharper burst of escaping air.
      this.envK[p] = Math.pow(10, -3 / ((0.012 - 0.006 * this.amp[this.i]!) * this.sampleRate));
      this.i++;
    }
    if (this.i < this.n) this.clock++;
    let y = 0; let any = false;
    for (let p = 0; p < this.people; p++) {
      const e = this.env[p]!;
      if (e > 0) {
        any = true;
        const nz = this.rng.bipolar() * e;
        y += this.cav[p]!.process(nz) * 2.5 + this.crack.process(nz * e) * 0.6;
        this.env[p] = e * this.envK[p]!; if (this.env[p]! < 1e-7) this.env[p] = 0;
      } else if (!this.cav[p]!.quiet) y += this.cav[p]!.process(0) * 2.5;
    }
    if (!any) {
      y += this.crack.process(0) * 0.6;
      if (++this.quietN > 64) { for (const c of this.cav) c.settle(); this.crack.settle(); this.quietN = 0; }
    } else this.quietN = 0;
    return (this.out = y);
  }
  clear(): void { this.n = 0; this.i = 0; this.env.fill(0); for (const c of this.cav) c.reset(); this.crack.reset(); this.out = 0; }
}

/**
 * Wood: a struck bar or block (woodblock, claves, log drum, a stick on wood). The modes of a free bar
 * (1 : 2.76 : 5.40 : 8.93), lossy and short; a hollow block adds its cavity. Wood loses highs fast.
 */
export class Wood {
  readonly bank: ModalBank;
  private readonly exc: Exciter;
  out = 0;
  constructor(readonly sampleRate: number, private readonly identity: () => AcousticIdentity) {
    this.bank = new ModalBank(sampleRate, 6);
    this.exc = new Exciter(sampleRate, 20);
  }
  get active(): boolean { return this.bank.ringing || this.exc.active; }
  configure(hz: number, t60: number, hollow: number): void {
    const id = this.identity();
    const r = [1, 2.76, 5.4, 8.93];
    for (let k = 0; k < 4; k++) this.bank.setMode(k, hz * r[k]! * (1 + id.spread('wood', k, 0.02)), t60 * Math.pow(0.45, k), [1, 0.55, 0.3, 0.18][k]!);
    this.bank.setMode(4, hz * 0.62, t60 * 0.5 * hollow + 0.01, 0.8 * hollow);
    this.bank.setMode(5, hz * 1.5, t60 * 0.3, 0.2);
    this.bank.active = 6;
  }
  strike(energy: number, hardness: number, position: number): void {
    // Striking at the centre misses the bar's second mode's node less than at a quarter; a simple shape.
    const p = clamp01(position);
    for (let k = 0; k < 4; k++) this.bank.setDrive(k, Math.cos(Math.PI * (k + 0.5) * p * 0.8));
    this.exc.strike(clamp01(energy), { hardness: clamp01(hardness), contactMs: 0.4 + 2 * (1 - hardness) });
  }
  process(): number { const x = this.exc.next(); return (this.out = this.bank.process(x) + 0.05 * x); }
  clear(): void { this.bank.clear(); this.exc.clear(); this.out = 0; }
}
