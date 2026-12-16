import { BreathPerformer, Exciter, FractionalDelay, type AcousticIdentity, type PlayerModel } from '@wubl/device';
import { Bore } from './bore.ts';

const TAU = 2 * Math.PI;
/** ln 2 / 1200: cents to a frequency factor, to first order (exact within 0.2 cent at ±50 cents). */
const CENT = Math.LN2 / 1200;

/**
 * Everything one note-to-note performance needs per sample, derived by the device from the model, the
 * pages and the note. Kept in one object so the per-sample loop reads plain fields.
 */
export interface Drive {
  jet: boolean;
  /** Reed: coupling ζ (how much air the open reed lets through) and the pressure that closes it. */
  zeta: number; pc: number;
  /** Jet: sensitivity (1 / thickness), offset from the edge, gain, delay as a fraction of the period. */
  jk: number; jy0: number; jg: number; jratio: number;
  /** Turbulence: level into the sound and into the jet, and the noise band's SVF coefficient and damping. */
  air: number; airJet: number; nf: number; nq: number;
  /** Pitch tendency (cents across the dynamic range) and the vibrato's pitch and pressure depth. */
  tendency: number; vibCents: number; vibPressure: number; vibHz: number;
  /** Mouthpiece sound mixed in directly (the reed's own buzz, the jet at the edge). */
  direct: number;
}

/** One player and one instrument: the breath, the embouchure, the bore. */
export class Voice {
  note = -1;
  held = false;
  on = false;
  /** Allocation order (older voices are stolen first). */
  age = 0;
  /** Frame of the last onset and the last release, for inference. */
  onFrame = -1e12; offFrame = -1e12;
  readonly bore: Bore;
  private readonly jetLine: FractionalDelay;
  readonly tongue: Exciter;
  breath: BreathPerformer;
  /** Current sounding frequency (Hz), its period in samples, and the hole share of radiation. */
  hz = 440; period = 109; holes = 0.5; x = 0.5;
  /** Blowing pressure as γ at full envelope (the dynamic mapped through the threshold), and the dynamic. */
  gamma = 0.5; dyn = 0.5;
  /** Pressure envelope (the player's air, shaped by articulation): value, target, rate; accent overshoot. */
  env = 0; private envT = 0; private envK = 0.01; private over = 0; private overK = 0.999;
  /** The tongue on the reed: 0 holds it shut … 1 free, and how fast it lets go. */
  private gate = 1; private gateK = 0.05;
  /** Flutter-tongue depth (0 off) and phase. */
  flutter = 0; private flPh = 0;
  /** A slur's disruption: the oscillation re-forming in the new fingering. */
  bubble = 0; private bubbleK = 0.99;
  /** Onset pitch scoop (cents) and its decay. */
  scoop = 0; private scoopK = 0.999;
  /** Vibrato: depth now and target (0–1 of the model's), delay left (samples), ramp, rate, phase. */
  vibAmt = 0; vibT = 0; vibWait = 0; vibK = 0.0005; vibHz = 5; private vibPh = 0;
  /** The jet's low-pass coefficient for this note (its response falls with frequency). */
  jlpK = 0.2;
  /** The jet's gain for this note (flattens the threshold across the range). */
  jgain = 0.1;
  /**
   * The lip's hold on the reed for this dynamic (× ζ): a player pinches for pianissimo, which narrows the
   * opening, keeps the oscillation small and nearly sinusoidal, and relaxes into a forte, where the reed
   * beats and the spectrum fills in.
   */
  lip = 1;
  /**
   * How much of the bore's sound gets out at this dynamic, and how bright (a one-pole low-pass
   * coefficient, 1 = open). The lips damp a softly blown reed and the player blows less air through the
   * instrument, so a pianissimo is quieter and darker than the oscillation alone makes it.
   */
  level = 1; toneK = 1; private tz = 0;
  /**
   * The player's ear: for the first periods of a fresh note a little of the note itself is fed to the
   * reed (the embouchure is set for the pitch it expects). A cone could otherwise start on its octave as
   * readily as on its fundamental; players avoid that, and so does this. Amplitude, decay, phase.
   */
  private aim = 0; private aimK = 0.999; private aimPh = 0;
  /** Static pitch offset of this note (identity, tuning, LENGTH), cents. */
  cents = 0;
  // Reed state: the junction's last solution.
  private u = 0;
  // Jet state.
  private jl = 0; private dcx = 0; private dcy = 0;
  // Noise (xorshift) and its band (state-variable filter).
  private ns = 1; private n1 = 0; private n2 = 0;
  /** Release puff (air after the tone): level and decay. */
  private puff = 0; private puffK = 0.99;
  /** Output of the last sample: radiated by the bore, and the mouthpiece's own sound. */
  rad = 0; mouth = 0;
  /** Peak of the last rendered stretch (to free the voice). */
  peak = 0;

  constructor(readonly sampleRate: number, identity: AcousticIdentity, capacity: number, stability: number, player: PlayerModel | null) {
    this.bore = new Bore(sampleRate, 24);
    this.jetLine = new FractionalDelay(Math.ceil(sampleRate / 24) + 8);
    this.tongue = new Exciter(sampleRate, 40);
    this.breath = new BreathPerformer(sampleRate, identity, { capacity, stability }, player);
  }

  /** Seed this note's noise (stable variation: the same note sounds the same after an unrelated edit). */
  seedNoise(seed: number): void { this.ns = (seed >>> 0) || 1; }

  /** Start the air with this attack time constant (s); `overshoot` is extra pressure (a kick to speak, an accent) fading over `overSeconds`. */
  attack(seconds: number, overshoot: number, tongueOpen: number, overSeconds = 0.07): void {
    const sr = this.sampleRate;
    this.envT = 1;
    this.envK = 1 - Math.exp(-1 / (Math.max(0.0005, seconds) * sr));
    this.over = overshoot; this.overK = Math.exp(-1 / (Math.max(0.01, overSeconds) * sr));
    if (tongueOpen > 0) { this.gate = 0.25; this.gateK = 1 - Math.exp(-1 / (tongueOpen * sr)); } else this.gate = 1;
  }
  /** Stop the air over this time constant (s), with a puff of released air. */
  release(seconds: number, puff: number): void {
    this.envT = 0;
    this.envK = 1 - Math.exp(-1 / (Math.max(0.0005, seconds) * this.sampleRate));
    this.puff = Math.max(this.puff, puff); this.puffK = Math.exp(-1 / (0.06 * this.sampleRate));
  }
  /** Slur: the bore is retuned by the caller; the oscillation wavers as it re-forms. */
  slur(disruption: number, seconds: number): void {
    this.bubble = Math.max(this.bubble, disruption);
    this.bubbleK = Math.exp(-1 / (Math.max(0.002, seconds) * this.sampleRate));
  }
  /** Lean the onset toward the note's own register (see `aim`). */
  aimAt(amount: number, seconds: number): void { this.aim = amount; this.aimK = Math.exp(-1 / (Math.max(0.002, seconds) * this.sampleRate)); this.aimPh = 0; }
  setScoop(cents: number, seconds: number): void { this.scoop = cents; this.scoopK = Math.exp(-1 / (Math.max(0.005, seconds) * this.sampleRate)); }

  /** Is anything still sounding or due to (air, bore, a burst, a puff)? */
  get busy(): boolean { return this.env > 0 || this.envT > 0 || !this.bore.idle || this.tongue.active || this.puff > 0; }

  clear(): void {
    this.bore.clear(); this.jetLine.clear(); this.tongue.clear();
    this.env = 0; this.envT = 0; this.over = 0; this.gate = 1; this.flutter = 0; this.bubble = 0; this.scoop = 0;
    this.vibAmt = 0; this.vibT = 0; this.vibWait = 0; this.vibPh = 0;
    this.u = 0; this.jl = 0; this.dcx = 0; this.dcy = 0; this.n1 = 0; this.n2 = 0; this.puff = 0;
    this.rad = 0; this.mouth = 0; this.peak = 0; this.tz = 0; this.aim = 0;
  }

  /**
   * One sample. Returns nothing: `rad` and `mouth` hold the output. The breath advances every sample,
   * sounding or not (the reserve refills in rests).
   */
  tick(d: Drive): void {
    const raw = this.breath.next();
    if (!this.on) { this.rad = 0; this.mouth = 0; return; }
    // The player's pressure: the breath's wavering and the articulation's envelope.
    const bp = this.breath.pressure;
    const wob = bp > 1e-9 ? raw / bp : 1;
    let env = this.env + (this.envT - this.env) * this.envK;
    if (this.envT === 0 && env < 1e-7) env = 0;
    this.env = env;
    // The air has (all but) stopped: the player's mouth damps what is left in the tube.
    this.bore.damping = this.envT === 0 && env < 0.02 ? 0.9 : 1;
    if (this.over !== 0) { this.over *= this.overK; if (this.over < 1e-6) this.over = 0; }
    if (this.gate < 1) { this.gate += (1 - this.gate) * this.gateK; if (this.gate > 0.9999) this.gate = 1; }
    // Vibrato (§9.7): a breath (pressure) vibrato with a little pitch, after its delay.
    let vib = 0;
    if (this.vibWait > 0) this.vibWait--;
    else if (this.vibAmt !== this.vibT) { this.vibAmt += (this.vibT - this.vibAmt) * this.vibK; if (Math.abs(this.vibAmt - this.vibT) < 1e-6) this.vibAmt = this.vibT; }
    if (this.vibAmt > 0 && env > 0) {
      this.vibPh += this.vibHz / this.sampleRate; if (this.vibPh >= 1) this.vibPh -= 1;
      vib = Math.sin(TAU * this.vibPh) * this.vibAmt;
    }
    let fl = 0;
    if (this.flutter > 0) { this.flPh += 23 / this.sampleRate; if (this.flPh >= 1) this.flPh -= 1; fl = this.flutter * (this.flPh < 0.45 ? -1 : 0.4); }
    let bub = 0;
    if (this.bubble > 0) { bub = this.bubble; this.bubble *= this.bubbleK; if (this.bubble < 1e-4) this.bubble = 0; }
    const pr = env * wob * (1 + this.over) * (1 + d.vibPressure * vib);
    const p = this.gamma * pr * (1 + fl);
    // Pitch: identity and tuning, the tendency with pressure, vibrato, the onset scoop.
    if (this.scoop !== 0) { this.scoop *= this.scoopK; if (Math.abs(this.scoop) < 1e-3) this.scoop = 0; }
    const cents = this.cents + d.tendency * (pr * this.dyn - 0.5) + d.vibCents * vib + this.scoop;
    this.bore.setBend(1 + cents * CENT);
    // Turbulence: band-limited noise (a state-variable filter around the model's air band).
    let s = this.ns; s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; this.ns = s;
    const wn = s / 2147483648 - 1;
    this.n1 += d.nf * this.n2; const hp = wn - this.n1 - d.nq * this.n2; this.n2 += d.nf * hp;
    const noise = this.n2;
    const t = this.tongue.active ? this.tongue.next() : 0;
    let out = 0; let mouth = 0;
    if (!d.jet) {
      // Reed (§9.2): a pressure-controlled valve. The flow through it is ζ·o·√Δp, where the opening
      // o = 1 − Δp/p_c closes as the pressure across the reed pushes it to the lay (and beats shut past
      // p_c). The reed is treated as quasi-static (its own resonance lies far above the notes played; with
      // inertia added, a cone jumps registers unpredictably), so the delay-free junction
      // Δp + ζ·o(Δp)·√Δp = p − p_in is solved for this very sample (Newton in u = sgn(Δp)·√|Δp|,
      // warm-started): no artificial sample of lag, which would flatten the note.
      const h = this.bore.incoming();
      const T = p * d.pc - h + 0.5 * t; // γ is the mouth pressure over the pressure that closes the reed
      const B = 1 / d.pc;
      const K = d.zeta * this.lip * this.gate * (1 - 0.6 * bub);
      let u = this.u;
      for (let it = 0; it < 3; it++) {
        const au = u < 0 ? -u : u; const dd = u * au;
        let o = 1 - B * dd; let dodu = -2 * B * au;
        if (o < 0) { o = 0; dodu = 0; } else if (o > 1.6) { o = 1.6; dodu = 0; }
        const g = dd + K * o * u - T;
        let gp = 2 * au + K * (o + u * dodu);
        if (gp < 0.05) gp = 0.05;
        u -= g / gp;
      }
      const dp = u * (u < 0 ? -u : u);
      let o = 1 - B * dp; o = o < 0 ? 0 : o > 1.6 ? 1.6 : o;
      this.u = u;
      const x = K * o * u;
      let lean = 0;
      if (this.aim > 0) { this.aimPh += this.hz / this.sampleRate; if (this.aimPh >= 1) this.aimPh -= 1; lean = this.aim * p * Math.sin(TAU * this.aimPh); this.aim *= this.aimK; if (this.aim < 1e-5) this.aim = 0; }
      this.bore.inject(x + 0.04 * t + lean);
      out = this.bore.radiated;
      const flow = x < 0 ? -x : x;
      mouth = d.direct * x + noise * (flow * d.air + 0.4 * d.air * bub * p) + 0.25 * t;
    } else {
      // Jet (§9.2): the jet is deflected by the air moving in the mouth hole, half a period earlier, and
      // splits on the edge; a faster jet (more pressure) arrives sooner, pulling the pitch up and, pushed
      // far enough, into the next register.
      const r = this.bore.returning();
      this.jetLine.write(r);
      const tau = this.period * d.jratio * (1.15 - 0.3 * p);
      const jd = this.jetLine.read(tau < 2 ? 2 : tau);
      this.jl += this.jlpK * (jd - this.jl);
      let xx = d.jk * this.jl + d.jy0 + d.airJet * noise * (1 + 2 * bub);
      xx = xx < -3 ? -3 : xx > 3 ? 3 : xx;
      const sat = (xx * (27 + xx * xx)) / (27 + 9 * xx * xx);
      const s0 = -this.jgain * p * sat + 0.3 * t;
      const hpo = s0 - this.dcx + 0.995 * this.dcy; this.dcx = s0; this.dcy = hpo;
      this.bore.feed(hpo);
      out = this.bore.radiated;
      mouth = d.direct * hpo + noise * p * d.air + 0.25 * t;
    }
    if (this.puff > 0) { mouth += noise * this.puff; this.puff *= this.puffK; if (this.puff < 1e-6) this.puff = 0; }
    if (this.toneK < 1) { this.tz += this.toneK * (out - this.tz); out = this.tz; }
    out *= this.level;
    this.rad = out; this.mouth = mouth;
    const a = (out < 0 ? -out : out) + (mouth < 0 ? -mouth : mouth);
    if (a > this.peak) this.peak = a;
  }

  /** Free the voice once nothing is left (exact silence from here). */
  settle(): void {
    if (this.on && !this.held && this.env === 0 && this.envT === 0 && this.bore.idle && !this.tongue.active && this.puff === 0) {
      this.on = false;
      this.u = 0; this.jl = 0; this.dcx = 0; this.dcy = 0; this.n1 = 0; this.n2 = 0; this.gate = 1;
      this.vibAmt = 0; this.over = 0; this.bubble = 0; this.scoop = 0; this.flutter = 0;
    }
  }
}
