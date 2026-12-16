/**
 * Membrane drums (§11.3, §11.4): a batter head as a bank of circular-membrane modes, an optional
 * resonant head coupled to it through the enclosed air, the shell (its own modes plus the air column
 * between the heads), and, for the snare, the wires (§11.6).
 *
 * - Where and with what the head is struck decides how energy spreads over its modes: the drive of
 *   mode (m, n) is the mode shape J_m(j_mn r) at the strike radius, averaged over the contact area. A
 *   centre strike excites only the axisymmetric modes; a hand or a mallet covers more of the head and
 *   loses the modes whose shape changes sign under it.
 * - A re-strike adds to the motion already there (`ModalBank.strike` semantics); the stick meets a
 *   head that is already moving, which shortens or lengthens the contact.
 * - Strong strikes raise the head's tension for a moment (tension modulation): the low modes start a
 *   little sharp and settle, a physical pitch fall that grows with energy, not a synth pitch envelope.
 * - The resonant head is driven by the air the batter head pushes (axisymmetric modes only) and pushes
 *   back: two coupled resonators that exchange energy, bounded by a `CouplingMatrix`.
 * - The wires rattle when the resonant head moves away from them faster than their tension lets them
 *   follow: the buzz is gated by the head's own motion, so it follows the head's period and dies with it.
 */
import { AcousticIdentity, CouplingMatrix, Exciter, ModalBank } from '@wubl/device';
import { MEMBRANE, Reso, Rng, clamp01, decay60, membraneShape } from './dsp.ts';

export interface DrumConfig {
  /** Head diameter, inches. */
  readonly inch: number;
  /** Fundamental of the batter head's (0,1) mode at the set tension, Hz. */
  readonly f01: number;
  /** Shell depth, inches. */
  readonly depth: number;
  /** Shell material 0 wood … 1 metal. */
  readonly metal: number;
  /** Decay of the batter head's lowest modes, seconds. */
  readonly t60: number;
  /** Internal damping (a pillow, gel, a felt strip), 0–1. */
  readonly damp: number;
  /** Resonant head 0 none (single-headed or ported) … 1 full. */
  readonly reso: number;
  /** Air loading 0 (open frame) … 1 (sealed kettle): pulls the low modes towards harmonic ratios. */
  readonly air: number;
  /** BODY: shell and cavity level, 0–1. */
  readonly body: number;
  /** High-mode damping (warmth, age of the head), 0–1. */
  readonly dull: number;
  /** Number of batter modes to compute (QUALITY). */
  readonly modes: number;
  /** Snare wires: 0 none. */
  readonly wires?: number;
  /** Cross-stick / rim modes (hoop and stick), 0 none. */
  readonly rim?: number;
}

export interface StrikeSpec {
  /** Energy 0–1 (stick speed). */
  readonly energy: number;
  /** 0 hand/soft mallet … 1 wooden tip on a hard head. */
  readonly hardness: number;
  /** Contact time at medium energy, ms. */
  readonly contactMs: number;
  /** Strike radius 0 centre … 1 rim. */
  readonly r: number;
  /** Contact radius as a fraction of the head (0 a point). */
  readonly area: number;
  /** Rim component 0 … 1 (rimshot, cross-stick). */
  readonly rim?: number;
  /** Head component 0 … 1 (a cross-stick barely touches the head). Default 1. */
  readonly head?: number;
  /** The beater (or a hand) stays on the head after the stroke: 0 rebound … 1 buried. */
  readonly bury?: number;
  /** A hand or stick resting on the head: 0 open … 1 fully muted. */
  readonly mute?: number;
}

const AXI = MEMBRANE.map((m, k) => (m.m === 0 ? k : -1)).filter((k) => k >= 0);

export class Drum {
  /** Axisymmetric batter modes (push air), the others, the resonant head and the shell + air column. */
  readonly axi: ModalBank;
  readonly asym: ModalBank;
  readonly resoBank: ModalBank;
  readonly shell: ModalBank;
  readonly rimBank: ModalBank;
  readonly exc: Exciter;
  private readonly rimExc: Exciter;
  private readonly coupling = new CouplingMatrix(2, { bound: 0.85 });
  private readonly cIn = new Float64Array(2);
  private readonly cOut = new Float64Array(2);
  // Mode tables (batter modes in MEMBRANE order).
  private readonly hz = new Float64Array(MEMBRANE.length);
  private readonly t60 = new Float64Array(MEMBRANE.length);
  private readonly gain = new Float64Array(MEMBRANE.length);
  private readonly bank = new Int8Array(MEMBRANE.length); // 0 axi, 1 asym
  private readonly slot = new Int8Array(MEMBRANE.length);
  private nModes = 0;
  private glide = 0; private glideK = 0;
  private tick = 0;
  private last = 0; private lastR = 0; private resoVel = 0;
  private headGain = 1; private resoGain = 0; private shellGain = 0; private rimGain = 0;
  private shellDrive = 0;
  private cfg: DrumConfig | null = null;
  private damping = 1;
  // Wires
  private wires = 0; private wireTh = 0; private wireEnv = 0; private wireK = 0; private wireG = 0;
  private readonly wRng = new Rng();
  private readonly w1: Reso; private readonly w2: Reso; private readonly w3: Reso;
  private wireQuiet = 0;
  /** Outputs of the last sample: batter head, resonant head, shell and air, rim, wires. */
  head = 0; resoOut = 0; shellOut = 0; rimOut = 0; wireOut = 0;
  /** Velocity of the resonant head (what the wires and the floor feel). */
  get resoMotion(): number { return this.resoVel; }

  constructor(readonly sampleRate: number, private readonly identity: () => AcousticIdentity, readonly name: string) {
    this.axi = new ModalBank(sampleRate, AXI.length);
    this.asym = new ModalBank(sampleRate, MEMBRANE.length - AXI.length);
    this.resoBank = new ModalBank(sampleRate, 6);
    this.shell = new ModalBank(sampleRate, 6);
    this.rimBank = new ModalBank(sampleRate, 5);
    this.exc = new Exciter(sampleRate, 40);
    this.rimExc = new Exciter(sampleRate, 10);
    this.w1 = new Reso(sampleRate); this.w2 = new Reso(sampleRate); this.w3 = new Reso(sampleRate);
    let a = 0; let b = 0;
    for (let k = 0; k < MEMBRANE.length; k++) { if (MEMBRANE[k]!.m === 0) { this.bank[k] = 0; this.slot[k] = a++; } else { this.bank[k] = 1; this.slot[k] = b++; } }
  }

  /** Nothing is touching it (no contact in progress): safe to let it sleep once it is inaudible. */
  get calm(): boolean { return !this.exc.active && !this.rimExc.active; }

  get active(): boolean {
    return this.axi.ringing || this.asym.ringing || this.resoBank.ringing || this.shell.ringing || this.rimBank.ringing || this.exc.active || this.rimExc.active || this.wireEnv > 0 || !this.w1.quiet;
  }

  /** Set the drum up (on a parameter change; keeps what is ringing). */
  configure(c: DrumConfig): void {
    this.cfg = c;
    const id = this.identity();
    const sr = this.sampleRate;
    const n = Math.max(4, Math.min(MEMBRANE.length, Math.round(c.modes)));
    this.nModes = n;
    const j01 = MEMBRANE[0]!.j;
    const damp = clamp01(c.damp);
    for (let k = 0; k < MEMBRANE.length; k++) {
      const md = MEMBRANE[k]!;
      let ratio = md.j / j01;
      // Air loading lowers the low modes, the (0,1) most and the (1,1)…(4,1) less, which pulls them
      // towards the near-harmonic series of a kettle or a sealed tom (Rossing).
      const load = c.air * (md.m === 0 ? 0.18 / md.n : md.n === 1 ? 0.24 / (1 + 0.6 * md.m) : 0.05);
      ratio *= 1 - load;
      if (md.m === 0 && md.n === 1) ratio = 1;
      const det = 1 + id.spread(`${this.name}-mode`, k, 0.006 + 0.01 * md.m * 0.1);
      const hz = c.f01 * ratio * det;
      // The (0,1) mode radiates strongly and so decays fastest; higher modes lose energy to the
      // head's internal damping, which grows with frequency (more with a dull or old head).
      const rad = md.m === 0 && md.n === 1 ? 0.55 : md.m === 0 ? 0.8 : 1.15;
      const t = c.t60 * rad * Math.pow(c.f01 / hz, 0.35 + 0.9 * c.dull) * (1 - 0.85 * damp * (md.m === 0 ? 1 : 0.6)) * (1 + id.spread(`${this.name}-t60`, k, 0.08));
      // What a microphone hears: monopole (m = 0) radiates best, dipoles and above less.
      const g = (md.m === 0 ? 1 : md.m === 1 ? 0.55 : 0.36 / Math.sqrt(md.m - 1)) * (k < n ? 1 : 0);
      this.hz[k] = hz; this.t60[k] = Math.max(0.01, t); this.gain[k] = g;
    }
    this.applyModes(1);
    this.axi.active = AXI.filter((k) => k < n).length;
    this.asym.active = n - this.axi.active;
    // The resonant head: tuned a little above the batter (as drummers tune), its axisymmetric modes.
    const reso = clamp01(c.reso);
    const fr = c.f01 * (1.12 + id.spread(`${this.name}-reso`, 0, 0.04));
    for (let k = 0; k < 4; k++) {
      const md = MEMBRANE[AXI[k]!]!;
      const hz = fr * (md.j / j01) * (1 - c.air * 0.18 / md.n + (k === 0 ? c.air * 0.18 : 0));
      this.resoBank.setMode(k, hz, c.t60 * 0.8 * Math.pow(c.f01 / hz, 0.5) * (1 - 0.7 * damp), [1, -0.5, 0.3, -0.2][k]!);
    }
    this.resoBank.active = reso > 0 ? (c.modes >= 20 ? 4 : 3) : 0;
    this.resoGain = 0.6 * reso;
    // Shell: wood is lossy and low-Q, metal rings. Plus the air column between the heads (c / 2L).
    const depthM = Math.max(0.03, c.depth * 0.0254);
    const diaM = Math.max(0.1, c.inch * 0.0254);
    const shellHz = (900 + 600 * c.metal) * Math.pow(0.36 / diaM, 0.8);
    const shellT = (0.04 + 0.28 * c.metal * c.metal) * (1 - 0.5 * damp);
    const ratios = [1, 1.47, 2.09, 2.83];
    // Slots: the two lowest shell modes, the air column and its octave, then the upper shell modes
    // (heard only at RENDER quality).
    const slot = [0, 1, 4, 5];
    for (let k = 0; k < 4; k++) this.shell.setMode(slot[k]!, shellHz * ratios[k]! * (1 + id.spread(`${this.name}-shell`, k, 0.03)), shellT * Math.pow(0.8, k), 0.5 / (k + 1));
    const col = 343 / (2 * depthM);
    this.shell.setMode(2, col, 0.05 + 0.08 * reso, 0.6);
    this.shell.setMode(3, col * 2, 0.04 + 0.05 * reso, 0.25);
    this.shell.active = c.modes >= 20 ? 6 : 4;
    this.shellGain = c.body * 0.9;
    this.shellDrive = 0.0025 * (0.4 + 0.6 * Math.min(2, c.depth / 6));
    // Rim and stick modes (cross-stick, rimshot): a steel hoop and a hickory stick.
    if ((c.rim ?? 0) > 0) {
      const rr = [[520, 0.09, 0.6], [1730, 0.06, 0.8], [2960, 0.05, 0.6], [4380, 0.035, 0.4], [6650, 0.02, 0.25]];
      for (let k = 0; k < 5; k++) this.rimBank.setMode(k, rr[k]![0]! * (1 + id.spread(`${this.name}-rim`, k, 0.03)), rr[k]![1]! * (1 + c.metal), rr[k]![2]!);
      this.rimBank.active = 5;
      this.rimGain = c.rim!;
    } else { this.rimBank.active = 0; this.rimGain = 0; }
    // Air coupling between the heads, held to a small-gain bound.
    const pk = Math.max(this.axi.peakGain(), this.resoBank.peakGain(), 1) * 3;
    this.coupling.setPeakGain(pk);
    const k = 0.6 * reso * (0.4 + 0.6 * c.air) / pk;
    this.coupling.set(0, 1, k); this.coupling.set(1, 0, k);
    // Tension modulation: how far the pitch rises per unit of energy (smaller, slacker heads move more).
    this.glideK = 0.05 * Math.pow(100 / Math.max(30, c.f01), 0.3);
    // Wires
    this.wires = clamp01(c.wires ?? 0);
    if (this.wires > 0) {
      this.wireTh = 0.0015 + 0.006 * this.wires; // tighter wires need more head motion to lift off
      this.wireK = decay60(0.05 + 0.22 * (1 - this.wires), sr);
      this.wireG = 1.6;
      this.w1.set(3100 * (1 + id.spread('wire', 0, 0.05)), 1.4); this.w2.set(5600, 1.8); this.w3.set(8800, 2.2);
    }
    this.headGain = 1;
  }

  /** Write the mode table into the banks with the batter modes' frequencies scaled by `f` (tension). */
  private applyModes(f: number, upto = MEMBRANE.length): void {
    for (let k = 0; k < upto; k++) {
      const b = this.bank[k] ? this.asym : this.axi;
      b.setMode(this.slot[k]!, this.hz[k]! * (k < 6 ? f : 1 + (f - 1) * 0.5), this.t60[k]! * this.damping, this.gain[k]!);
    }
  }

  /** Strike the head: set where the energy goes, then the contact pulse. */
  strike(s: StrikeSpec): void {
    if (!this.cfg) return;
    const r = clamp01(s.r); const area = Math.max(0, s.area);
    for (let k = 0; k < MEMBRANE.length; k++) {
      const w = k < this.nModes ? membraneShape(k, r, area) : 0;
      (this.bank[k] ? this.asym : this.axi).setDrive(this.slot[k]!, w);
    }
    // A beater left on the head damps it (most of all the low, centre modes); a rebound releases it.
    // A hand resting on the head (a mute, a cross-stick's palm) shortens every mode.
    const d = (1 - 0.75 * clamp01(s.bury ?? 0)) * (1 - 0.9 * clamp01(s.mute ?? 0));
    if (Math.abs(d - this.damping) > 1e-6) { this.damping = d; this.applyModes(1 + this.glide); }
    // The stick meets a head already moving: towards it shortens the contact and adds a little.
    const meet = Math.tanh((this.head - this.last) * 40);
    const e = clamp01(s.energy) * (1 + 0.15 * meet);
    const head = s.head ?? 1;
    if (head > 0) this.exc.strike(e * head, { hardness: clamp01(s.hardness), contactMs: Math.max(0.1, s.contactMs * (1 - 0.2 * meet)) });
    const rim = (s.rim ?? 0) * this.rimGain;
    if (rim > 0) this.rimExc.strike(e * rim, { hardness: 0.95, contactMs: 0.35 });
  }

  /**
   * One sample. `drive` adds an external excitation through the strike's mode shapes (a brush);
   * `air` pushes the resonant head (sympathetic coupling from the rest of the kit). Returns the sum.
   */
  process(drive: number, air: number): number {
    const e = this.exc.next() + drive;
    // Coupling through the air: last sample's outputs.
    this.cIn[0] = this.axiPrev; this.cIn[1] = this.resoPrev;
    this.coupling.apply(this.cIn, this.cOut);
    const ya = this.axi.process(e + this.cOut[0]!);
    const yb = this.asym.process(e);
    const yr = this.resoGain > 0 ? this.resoBank.process(this.cOut[1]! + air) : 0;
    this.axiPrev = ya; this.resoPrev = yr;
    const head = ya + yb;
    const sh = this.shellGain > 0 ? this.shell.process((head + yr) * this.shellDrive + e * 0.02) : 0;
    const re = this.rimGain > 0 ? this.rimBank.process(this.rimExc.next()) : 0;
    this.last = this.head;
    this.head = head + 0.12 * e;
    this.resoVel = yr - this.lastR + (ya - this.axiLast) * (this.resoGain > 0 ? 0.15 : 1);
    this.lastR = yr; this.axiLast = ya;
    this.resoOut = yr * this.resoGain;
    this.shellOut = sh * this.shellGain;
    this.rimOut = re;
    // Tension modulation, every 32 samples (an absolute count, so block size never matters).
    if (++this.tick >= 32) {
      this.tick = 0;
      const en = this.axi.energy() + 0.3 * this.asym.energy();
      const g = Math.min(0.08, this.glideK * Math.sqrt(en));
      if (Math.abs(g - this.glide) > 0.0004 || (g === 0 && this.glide !== 0)) { this.glide = g; this.applyModes(1 + g, 8); }
    }
    return this.head * this.headGain + this.resoOut + this.shellOut + this.rimOut;
  }
  private axiPrev = 0; private resoPrev = 0; private axiLast = 0;

  /**
   * The wires under the resonant head, driven by its motion (and by `extra`, air from the kick and
   * toms): they lift off when the head pulls away faster than their tension can follow and slap back,
   * so they buzz in time with the head. `seed` reseeds their noise at each stroke.
   */
  wiresProcess(extra: number): number {
    if (this.wires <= 0) return (this.wireOut = 0);
    const v = this.resoVel + extra;
    const ex = Math.max(0, Math.abs(v) * this.wireG - this.wireTh);
    let y = 0;
    if (ex > 0 || this.wireEnv > 0) {
      this.wireEnv = Math.max(this.wireEnv * this.wireK, ex);
      if (this.wireEnv < 1e-7) this.wireEnv = 0;
      const n = this.wRng.bipolar() * (0.6 * ex + 0.4 * this.wireEnv) * 60;
      y = this.w1.process(n) + 0.8 * this.w2.process(n) + 0.5 * this.w3.process(n);
      this.wireQuiet = 0;
    } else if (!this.w1.quiet) {
      y = this.w1.process(0) + 0.8 * this.w2.process(0) + 0.5 * this.w3.process(0);
      if (++this.wireQuiet > 64) { this.w1.settle(); this.w2.settle(); this.w3.settle(); this.wireQuiet = 0; }
    }
    return (this.wireOut = y * this.wires);
  }

  reseedWires(seed: number): void { this.wRng.seed(seed); }

  clear(): void {
    this.axi.clear(); this.asym.clear(); this.resoBank.clear(); this.shell.clear(); this.rimBank.clear();
    this.exc.clear(); this.rimExc.clear();
    this.w1.reset(); this.w2.reset(); this.w3.reset();
    this.wireEnv = 0; this.head = 0; this.last = 0; this.lastR = 0; this.resoVel = 0; this.axiPrev = 0; this.resoPrev = 0; this.axiLast = 0;
    this.resoOut = 0; this.shellOut = 0; this.rimOut = 0; this.wireOut = 0;
    if (this.glide !== 0) { this.glide = 0; this.applyModes(1); }
  }
}
