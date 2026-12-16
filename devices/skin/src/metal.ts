/**
 * Metallic percussion (§11.8, §11.9): cymbals and the hi-hat as dense inharmonic modal banks.
 *
 * Where the stick lands decides which modes it reaches: each mode has a smooth, identity-seeded shape
 * across the cymbal (spatial wavenumber growing with its frequency), so moving from the bell through
 * the bow to the edge redistributes energy continuously; the bell has its own long, tonal modes. The
 * modes lose their highs faster than their lows. Strikes add to what is ringing (a roll builds up, a
 * second crash is not the first restarting). Energy also flows from the struck modes into a dense,
 * high wash (the shimmer that blooms after a crash): a stochastic residual whose level follows the
 * bank's energy with a delay, so it rises after the strike and falls with the cymbal. A choke damps
 * every mode at once and makes the hand's contact sound.
 *
 * The hi-hat is one instrument: two cymbals with a continuous gap. Closing the gap damps the modes
 * (more with more foot pressure) and, while the cymbals still vibrate across a small gap, they collide:
 * the sizzle of a half-open hat comes from that contact, not from a separate sample. Closing the pedal
 * claps the two together (the chick), and a quick close and reopen is the splash.
 */
import { AcousticIdentity, Exciter, MechanicalNoise, ModalBank } from '@wubl/device';
import { Reso, Rng, clamp01, smoothstep, valueNoise } from './dsp.ts';

export interface CymbalConfig {
  readonly inch: number;
  /** 0 dark (thin, hand-hammered, old) … 1 bright (lathed, B8, new). */
  readonly bright: number;
  /** Decay of its lowest modes, seconds. */
  readonly t60: number;
  /** Bell size, 0–1. */
  readonly bell: number;
  /** Trashiness (rivets, cracks, a chain): more wash, 0–1. */
  readonly trash: number;
  /** Modes to compute (QUALITY). */
  readonly modes: number;
}

export interface CymbalStrike {
  readonly energy: number;
  /** 0 soft mallet … 1 stick tip. */
  readonly hardness: number;
  /** Region 0 bell … 0.5 bow … 1 edge (the shoulder of the stick meets the edge). */
  readonly region: number;
  readonly seed: number;
}

/** A cymbal: modes, the bloom of the wash, choke, and a mallet roll for a swell. */
export class Cymbal {
  readonly bank: ModalBank;
  readonly exc: Exciter;
  readonly hand: MechanicalNoise;
  private readonly maxModes: number;
  private n = 0;
  private readonly hz: Float64Array; private readonly t60: Float64Array; private readonly gain: Float64Array;
  private readonly wave: Float64Array; private readonly phase: Float64Array; private readonly bellW: Float64Array;
  private wash = 0; private washT = 0; private washUp = 0; private washDn = 0; private washK = 0;
  private readonly r1: Reso; private readonly r2: Reso; private readonly r3: Reso;
  private readonly rng = new Rng();
  private tick = 0;
  private choked = false;
  private quietN = 0;
  // Swell: a two-mallet roll that grows until released.
  private rolling = false; private rollT = 0; private rollNext = 0; private rollTarget = 0; private rollSeed = 0; private rollN = 0; private rollRise = 3;
  out = 0;

  constructor(readonly sampleRate: number, maxModes: number, private readonly identity: () => AcousticIdentity, readonly name: string) {
    this.maxModes = maxModes;
    this.bank = new ModalBank(sampleRate, maxModes);
    this.exc = new Exciter(sampleRate, 20);
    this.hand = new MechanicalNoise(sampleRate, 2);
    this.hz = new Float64Array(maxModes); this.t60 = new Float64Array(maxModes); this.gain = new Float64Array(maxModes);
    this.wave = new Float64Array(maxModes); this.phase = new Float64Array(maxModes); this.bellW = new Float64Array(maxModes);
    this.r1 = new Reso(sampleRate); this.r2 = new Reso(sampleRate); this.r3 = new Reso(sampleRate);
  }

  get active(): boolean { return this.bank.ringing || this.exc.active || this.wash > 0 || !this.r1.quiet || this.hand.active || this.rolling; }
  /** No stick, hand or roll in progress. */
  get calm(): boolean { return !this.exc.active && !this.rolling && !this.hand.active; }

  configure(c: CymbalConfig, decay = 1): void {
    const id = this.identity();
    const n = Math.max(8, Math.min(this.maxModes, Math.round(c.modes)));
    this.n = n;
    const inch = Math.max(6, c.inch);
    const fLo = 4300 / inch; // a 20" ride's lowest modes near 200 Hz
    const fHi = 11000 + 6000 * c.bright;
    const nb = Math.max(2, Math.round(3 + 5 * c.bell));
    let bellN = 0;
    for (let k = 0; k < this.maxModes; k++) {
      // Plate modes crowd together upwards; spacing jittered per instrument.
      // Spread over the modes computed at this QUALITY, so fewer modes still reach the top of the range.
      const u = (k + 0.5 + 0.45 * id.bipolar(`${this.name}-f`, k)) / n;
      let hz = fLo + (fHi - fLo) * Math.pow(Math.max(0, u), 1.45);
      const isBell = k < n && k % Math.max(2, Math.floor(n / nb)) === 1;
      // The bell: a thick dome with its own few, inharmonic partials.
      if (isBell) { const j = bellN++; hz = 640 * (BELL[j % BELL.length]! + 0.04 * id.bipolar(`${this.name}-b`, j)) * Math.sqrt(16 / inch) * (1 + 0.3 * c.bell); }
      const t = c.t60 * decay * Math.pow(fLo / hz, 0.16 + 0.16 * (1 - c.bright)) * (isBell ? 1.8 : 1) * (1 + id.spread(`${this.name}-t`, k, 0.12));
      const g = Math.pow(hz / fLo, -0.15 + 0.25 * c.bright) * radiation(hz, 2200 + 1000 * c.bright) * (isBell ? 1.8 : 1) * (0.8 + 0.4 * id.unit(`${this.name}-g`, k));
      this.hz[k] = hz; this.t60[k] = Math.max(0.03, t); this.gain[k] = k < n ? g : 0;
      this.wave[k] = 1.2 + 9 * Math.sqrt(hz / fHi) * (1 + 0.2 * id.bipolar(`${this.name}-w`, k));
      this.phase[k] = id.unit(`${this.name}-p`, k);
      this.bellW[k] = isBell ? 1 : 0;
      this.bank.setMode(k, hz, this.t60[k]!, this.gain[k]!);
    }
    this.bank.active = n;
    this.choked = false;
    // The wash: what a dense bank of thousands of high modes sounds like, summarised.
    this.washUp = 1 - Math.exp(-1 / (0.045 * this.sampleRate / 32));
    this.washDn = 1 - Math.exp(-1 / (0.012 * this.sampleRate / 32));
    this.washK = (0.5 + 1.5 * c.trash) * (0.6 + 0.6 * c.bright);
    this.r1.set(5200 + 2400 * c.bright, 1.3); this.r2.set(8600 + 2000 * c.bright, 1.6); this.r3.set(12500, 2.2);
  }

  /** Point the strike at a region: each mode's shape there, plus the bell. */
  private aim(region: number): void {
    const r = clamp01(region);
    const bellness = smoothstep(1 - r / 0.22);
    for (let k = 0; k < this.n; k++) {
      const shape = Math.sin(Math.PI * (r * this.wave[k]! + this.phase[k]!));
      // The edge reaches the low, flexible modes most; the bow is balanced; the bell its own.
      const lowBoost = 1 + 1.2 * r * Math.max(0, 1 - k / (0.35 * this.n));
      this.bank.setDrive(k, (1 - bellness) * shape * lowBoost * (this.bellW[k]! ? 0.2 : 1) + bellness * (this.bellW[k]! ? 2.2 : 0.12 * shape));
    }
  }

  strike(s: CymbalStrike): void {
    if (this.choked) { this.choked = false; this.bank.damp(1); }
    this.aim(s.region);
    const e = clamp01(s.energy);
    // A tip is short and bright; the shoulder of the stick on the edge is broader; a mallet is soft.
    this.exc.strike(e, { hardness: clamp01(s.hardness), contactMs: 0.1 + 0.25 * Math.pow(1 - e, 1.5) + 0.8 * Math.pow(1 - clamp01(s.hardness), 2) + 0.15 * clamp01(s.region) });
    this.rng.seed(s.seed);
  }

  /** Grab it: rapid damping and the hand's contact. */
  choke(energy: number, seed: number): void {
    this.choked = true;
    this.bank.damp(0.035);
    this.washT = 0; this.wash *= 0.3;
    this.rolling = false;
    this.hand.trigger({ level: 0.03 * (0.4 + clamp01(energy)), hz: 900, q: 0.8, decay: 0.06, click: 0.2, thumpHz: 140 }, seed);
  }

  /** Start a mallet roll that swells towards `target` over `rise` seconds and holds until `release`. */
  swell(target: number, rise: number, seed: number): void {
    this.rolling = true; this.rollT = 0; this.rollNext = 0; this.rollTarget = clamp01(target); this.rollSeed = seed >>> 0; this.rollN = 0;
    this.rollRise = Math.max(0.5, rise);
  }
  release(): void { this.rolling = false; }

  process(): number {
    if (this.rolling) {
      if (this.rollT >= this.rollNext) {
        // Two mallets alternating about 7 strokes a second each; each stroke a little uneven.
        const k = this.rollN++;
        const u = valueNoise(this.rollSeed, k * 0.37);
        const prog = Math.min(1, this.rollT / (this.rollRise * this.sampleRate));
        const lvl = this.rollTarget * (0.04 + 0.96 * prog * prog) * (1 + 0.12 * u) * (k % 2 ? 0.93 : 1);
        this.strike({ energy: lvl, hardness: 0.2, region: 0.86 + 0.06 * (k % 2), seed: this.rollSeed + k });
        this.rollNext += Math.round(this.sampleRate / (13.5 + 1.5 * u));
      }
      this.rollT++;
    }
    const x = this.exc.next();
    const y = this.bank.process(x);
    // Bloom: the wash follows the energy, rising slower than it falls.
    if (++this.tick >= 32) {
      this.tick = 0;
      this.washT = this.choked ? 0 : this.washK * Math.sqrt(this.bank.energy()) * 0.05;
    }
    this.wash += (this.washT - this.wash) * (this.washT > this.wash ? this.washUp : this.washDn) / 32;
    if (this.wash < 1e-8 && this.washT === 0) this.wash = 0;
    let w = 0;
    if (this.wash > 0) {
      const nz = this.rng.bipolar() * this.wash;
      w = this.r1.process(nz) + 0.8 * this.r2.process(nz) + 0.5 * this.r3.process(nz);
      this.quietN = 0;
    } else if (!this.r1.quiet) {
      w = this.r1.process(0) + 0.8 * this.r2.process(0) + 0.5 * this.r3.process(0);
      if (++this.quietN > 64) { this.r1.settle(); this.r2.settle(); this.r3.settle(); this.quietN = 0; }
    }
    return (this.out = y * 0.06 + w + this.hand.next() + 0.02 * x);
  }

  clear(): void {
    this.bank.clear(); this.exc.clear(); this.hand.clear(); this.r1.reset(); this.r2.reset(); this.r3.reset();
    this.wash = 0; this.washT = 0; this.rolling = false; this.out = 0;
    if (this.choked) { this.choked = false; this.bank.damp(1); }
  }
}

export interface HatConfig {
  readonly inch: number;
  /** −1 light … +1 heavy (a heavy top is drier and tighter). */
  readonly weight: number;
  readonly bright: number;
  readonly modes: number;
  /** Foot pressure when closed, 0–1. */
  readonly pressure: number;
}

/**
 * How well a mode radiates. A thin bronze plate below its coincidence frequency (a few kHz) moves air
 * poorly: the low modes ring in the metal but are quiet in the room, which is why a cymbal sounds
 * bright though its lowest modes sit near 200 Hz.
 */
/** A cymbal bell's partials relative to its lowest (inharmonic, after measured bell spectra). */
const BELL = [1, 1.71, 2.39, 3.12, 3.86, 4.67, 5.41, 6.3];

export function radiation(hz: number, fc: number): number { const q = Math.pow(hz / fc, 1.5); return q / (1 + q); }

/** The hi-hat: one pair of cymbals with a continuous opening (§11.9). */
export class HiHat {
  readonly bank: ModalBank;
  readonly exc: Exciter;
  readonly mech: MechanicalNoise;
  private readonly maxModes: number;
  private n = 0;
  private readonly hz: Float64Array; private readonly t60: Float64Array; private readonly wave: Float64Array; private readonly phase: Float64Array;
  /** Gap between the cymbals 0 (closed, pressed) … 1 (fully open), where the foot wants it, and how fast it moves. */
  opening = 0; target = 0; private rate = 0;
  private pressure = 0.6;
  private damp = 1;
  private tick = 0;
  private sizz = 0;
  private readonly s1: Reso; private readonly s2: Reso;
  private readonly rng = new Rng();
  private quietN = 0;
  private splashBack = -1;
  out = 0;

  constructor(readonly sampleRate: number, maxModes: number, private readonly identity: () => AcousticIdentity) {
    this.maxModes = maxModes;
    this.bank = new ModalBank(sampleRate, maxModes);
    this.exc = new Exciter(sampleRate, 12);
    this.mech = new MechanicalNoise(sampleRate, 3);
    this.hz = new Float64Array(maxModes); this.t60 = new Float64Array(maxModes); this.wave = new Float64Array(maxModes); this.phase = new Float64Array(maxModes);
    this.s1 = new Reso(sampleRate); this.s2 = new Reso(sampleRate);
  }

  get active(): boolean { return this.bank.ringing || this.exc.active || this.mech.active || this.sizz > 0 || !this.s1.quiet || this.opening !== this.target; }
  /** No stick, no chick, the foot still. */
  get calm(): boolean { return !this.exc.active && !this.mech.active && this.opening === this.target; }

  configure(c: HatConfig): void {
    const id = this.identity();
    const n = Math.max(8, Math.min(this.maxModes, Math.round(c.modes)));
    this.n = n;
    const fLo = 5600 / Math.max(8, c.inch);
    const fHi = 13500 + 4000 * c.bright;
    for (let k = 0; k < this.maxModes; k++) {
      // Two cymbals: every other mode belongs to the bottom one, a few percent apart.
      const u = (k + 0.5 + 0.45 * id.bipolar('hat-f', k)) / n;
      const hz = (fLo + (fHi - fLo) * Math.pow(Math.max(0, u), 1.3)) * (k % 2 ? 1.035 : 1);
      const t = (1.6 + 0.6 * c.bright - 0.5 * c.weight) * Math.pow(fLo / hz, 0.15) * (1 + id.spread('hat-t', k, 0.1));
      this.hz[k] = hz; this.t60[k] = Math.max(0.05, t);
      this.wave[k] = 1 + 8 * Math.sqrt(hz / fHi); this.phase[k] = id.unit('hat-p', k);
      this.bank.setMode(k, hz, this.t60[k]!, k < n ? Math.pow(hz / fLo, -0.1 + 0.2 * c.bright) * radiation(hz, 3000 + 1000 * c.bright) * (0.8 + 0.4 * id.unit('hat-g', k)) : 0);
    }
    this.bank.active = n;
    this.pressure = clamp01(c.pressure);
    this.s1.set(7200 + 1500 * c.bright, 1.1); this.s2.set(11000, 1.8);
    this.updateDamp(true);
  }

  /** The foot moves the gap towards `target` (0–1) at `speed` (0 slow … 1 a fast stamp). */
  foot(target: number, speed: number): void {
    this.target = clamp01(target);
    this.rate = 1 / ((0.06 - 0.045 * clamp01(speed)) * this.sampleRate);
  }

  /**
   * The pedal stroke: the foot lifts a little and stamps the cymbals together. From a closed hat the
   * lift happens as the note arrives (it makes no sound of its own), so the chick follows by the few
   * milliseconds the closing takes, never before the note.
   */
  stamp(speed: number): void {
    const lift = 0.04 + 0.12 * clamp01(speed);
    if (this.opening < lift) this.opening = lift;
    this.foot(0, 0.25 + 0.75 * clamp01(speed));
  }

  /** Set the opening at once (the hat is silent: nothing to hear of the move). */
  place(opening: number): void { this.opening = this.target = clamp01(opening); this.updateDamp(true); }

  /** Close and reopen at once: the splash. */
  splash(speed: number): void { this.splashBack = this.opening > 0.25 ? this.opening : Math.max(0.6, this.target); this.foot(0, speed); }

  /** A stick on the top cymbal at `region` (0 bell … 1 edge, where the shank meets it). */
  strike(energy: number, hardness: number, region: number, seed: number): void {
    const r = clamp01(region);
    const e = clamp01(energy);
    // A hard stroke flexes the whole cymbal (the low modes) and drives it into the bottom one; a light
    // one only sets the top's surface ringing.
    const flex = 0.8 * r + 2.5 * e * e;
    for (let k = 0; k < this.n; k++) this.bank.setDrive(k, Math.sin(Math.PI * (r * this.wave[k]! + this.phase[k]!)) * (1 + flex * Math.max(0, 1 - k / (0.4 * this.n))));
    this.exc.strike(e, { hardness: clamp01(hardness), contactMs: 0.12 + 0.25 * Math.pow(1 - e, 1.5) + 0.8 * Math.pow(1 - clamp01(hardness), 2) + 0.15 * r });
    this.rng.seed(seed);
  }

  private updateDamp(force = false): void {
    // Closed and pressed: a few tens of ms; open: the cymbals ring on.
    const g = this.opening;
    const closed = 0.012 + 0.05 * (1 - this.pressure);
    const x = Math.min(1, g / 0.7); const d = closed + (1 - closed) * (1 - (1 - x) * (1 - x));
    if (force || Math.abs(d - this.damp) > 0.03 * Math.max(0.05, this.damp)) { this.damp = d; this.bank.damp(d); }
  }

  process(): number {
    // The foot.
    if (this.opening !== this.target) {
      const before = this.opening;
      const step = this.rate;
      this.opening = this.target > before ? Math.min(this.target, before + step) : Math.max(this.target, before - step);
      if (this.opening === 0 && before > 0) {
        // The cymbals meet: the chick, as hard as the foot came down.
        const speed = Math.max(0, Math.min(1, (step * this.sampleRate - 12) / 50));
        this.strike(0.9 * speed, 0.55, 0.95, (this.rng.unit() * 4294967296) >>> 0);
        this.mech.trigger({ level: 0.15 * speed, hz: 1500, q: 0.9, decay: 0.03, click: 0.5, thumpHz: 0 }, 77);
        if (this.splashBack >= 0) { this.foot(this.splashBack, 0.8); this.splashBack = -1; }
      }
    }
    if (++this.tick >= 32) { this.tick = 0; this.updateDamp(); }
    const x = this.exc.next();
    const y = this.bank.process(x);
    // Contact: the cymbals collide wherever their motion exceeds the gap.
    const gap = 0.0005 + 0.03 * this.opening;
    const ex = this.opening < 0.6 ? Math.max(0, Math.abs(y) * 0.05 - gap) * (1 - smoothstep(this.opening / 0.6)) : 0;
    let s = 0;
    if (ex > 0 || this.sizz > 0) {
      this.sizz = Math.max(this.sizz * 0.9985, ex);
      if (this.sizz < 1e-8) this.sizz = 0;
      // Pressed shut the plates mostly damp each other; half open they clash freely (the slosh).
      const nz = this.rng.bipolar() * this.sizz * (1.2 + 6 * Math.sin(Math.PI * Math.min(1, this.opening / 0.6)));
      s = this.s1.process(nz) + 0.6 * this.s2.process(nz);
      this.quietN = 0;
    } else if (!this.s1.quiet) {
      s = this.s1.process(0) + 0.6 * this.s2.process(0);
      if (++this.quietN > 64) { this.s1.settle(); this.s2.settle(); this.quietN = 0; }
    }
    return (this.out = y * 0.07 + s + this.mech.next() + 0.02 * x);
  }

  clear(): void {
    this.bank.clear(); this.exc.clear(); this.mech.clear(); this.s1.reset(); this.s2.reset(); this.sizz = 0; this.out = 0;
    this.splashBack = -1;
  }
}
