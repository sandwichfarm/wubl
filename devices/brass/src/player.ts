import { BreathPerformer, Radiator, type AcousticIdentity } from '@wubl/device';
import { Bore, Bq, Lips, Steepen, lipFlow, type BoreShape } from './physics.ts';
import { change, finger, type Change, type Fingering } from './fingering.ts';
import type { Instrument } from './models.ts';

/**
 * One brass player and their instrument (LI-001 §12.2–12.9): breath (`BreathPerformer`), tongue, lips,
 * bore, bell (mute, hand) and the radiated sound. State carries across notes: the air column keeps
 * ringing through a re-tongued note, a slur moves the lips to another resonance while the air keeps
 * flowing, a valve or the slide changes the tube under a sounding note (§3.4, §12.7).
 *
 * Every per-sample path is allocation-free and deterministic; control-rate work runs on a counter kept
 * in the player, so it does not depend on how the host splits blocks.
 */

/** How a note begins (§12.6). */
export const ONSETS = ['air', 'soft', 'tongued', 'accent', 'breath', 'legato', 'delayed', 'unstable', 'immediate', 'glissando'] as const;
export type Onset = (typeof ONSETS)[number];

/** The acoustic load in and on the bell: a mute's and the hand's effect, already blended by depth. */
export interface BellLoad {
  /** Multiplies the bell cutoff; adds to the reflection; sharpens the flare. */
  readonly cutoff: number;
  readonly reflect: number;
  readonly flare: number;
  /** Extra mouth pressure needed (resistance), as a factor. */
  readonly resistance: number;
  /** Radiation through the mute or past the hand: high-pass, a resonance, low-pass, level. */
  readonly hp: number; readonly peakHz: number; readonly peakDb: number; readonly peakQ: number; readonly lp: number; readonly gain: number;
}
export const OPEN_BELL: BellLoad = { cutoff: 1, reflect: 0, flare: 0, resistance: 1, hp: 0, peakHz: 1000, peakDb: 0, peakQ: 1, lp: 0, gain: 1 };

/** Settings the device derives from its parameters and hands to every player. */
export interface Style {
  /** Mouth pressure at fff (model units) and the TOUCH-shaped dynamic curve exponent. */
  pressure: number;
  /** Lip tension (ratio offset), quality and compliance scales, rest-aperture scale. */
  tension: number; lipQ: number; compliance: number; aperture: number;
  /** Embouchure stability 0–1 and LIFE 0–1 (how much natural variation shows). */
  stable: number; life: number;
  /** Bore: cutoff scale, reflection offset, flare offset, cylinder offset, tuning slide cents. */
  cutoff: number; reflect: number; flare: number; cylinder: number; slide: number;
  /** Tongue hardness 0–1, slur time ms, slide/valve speed scale. */
  tongue: number; slurMs: number; actionScale: number;
  /** Vibrato depth (cents), rate (Hz), delay (s). */
  vibDepth: number; vibRate: number; vibDelay: number;
  /** How much effort shows 0–1; recovery rate scale. */
  effort: number; recover: number;
  /** Bell load (mute). HAND 0–100: 50 is the instrument's own (a horn player's hand, none for others). */
  load: BellLoad; handParam: number;
  /** Air noise 0–1 (breathiness). */
  air: number;
  /** Wear 0–1 (AGE): leaky valves, uneven slots, louder mechanics. */
  age: number;
  /** Oversampling of the steepening stage (1 or 2); steepening scale. */
  os: number; steep: number;
}

/**
 * `BreathPerformer` takes capacity, inhalation and stability only at construction; the PLAYER page moves
 * them live, so they are set on the instance (library candidate: `BreathPerformer.configure`).
 */
interface Tunable { capacity: number; inhale: number; stability: number }

const SOFT = 0.1;
/** The breath model's rate divider. */
const BREATH_DIV = 4;
/** How much of the lips' slow displacement the embouchure takes up. */
const HOLD = 0.85;
/** Seconds of silence after which a player is rested. */
export const REST = 1.5;
/** Steepening: samples of shift per unit of internal pressure at full cylinder. */
const STEEP = 40;
const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

export class Player {
  readonly bore: Bore;
  readonly lips: Lips;
  readonly steep = new Steepen();
  readonly rad: Radiator;
  readonly breath: BreathPerformer;
  private readonly hp = new Bq(); private readonly pk = new Bq(); private readonly lp = new Bq();
  private muted = false;
  private muteGain = 1;
  inst: Instrument;
  identity: AcousticIdentity;

  /** The written note this player is sounding (−1: none), its frequency and fingering. */
  note = -1;
  hz = 220;
  fing: Fingering | null = null;
  /** 0 idle, 1 waiting to speak, 2 blowing, 3 released (ringing out), 4 breathing (mid-note breath). */
  phase = 0;
  private wait = 0;
  /** What the next onset does when the wait ends. */
  private pending: { hz: number; dyn: number; onset: Onset; reg: number; seed: number; legato: boolean } = { hz: 220, dyn: 0.5, onset: 'tongued', reg: 0.5, seed: 0, legato: false };

  /** Dynamic now (0–1) and its target (expression). */
  dyn = 0.5;
  /** Mouth-pressure factor during an onset shape (air-led ramps, delayed speech), 1 when settled. */
  private shape = 1; private shapeK = 1; private shapeTarget = 1;
  /** Tongue gate on the lip opening, its target and rate; accent overshoot. */
  private gate = 1; private gateRate = 1; private gateHold = 0;
  private accent = 0; private accentK = 0.999;
  /** Lip centre now and target (Hz), glide per update, quality, compliance, rest opening. */
  private lipHz = 220; private lipTarget = 220; private lipGlide = 1;
  private x0 = 0.02;
  private delta = 0;
  /** Intonation by ear: cents of correction, zero-crossing tracker state. */
  private corr = 0; private centre = 0; private applied = 0; private xm = 0; private prevX = 0; private lastCross = -1; private clock = 0; private amp = 0;
  private hold = 0;
  /** Support: how much more air than planned the player gives a note that will not speak yet (soft notes
   * in an awkward slot take a moment, §12.6); remembered, half, into the next note. Bad periods in a row
   * (the note has cracked to another partial). */
  private support = 1; private bad = 0;
  /** The lips' slow displacement and its smoothing coefficient (about 15 ms). */
  private useHp = false; private usePk = false; private useLp = false;
  private bdiv = BREATH_DIV - 1; private bp = 0; private vibMul = 1;
  private xdc = 0; private readonly xdcK: number; private readonly dynK: number;
  /** Samples silent. */
  private idle = 0;
  /** The player's own tendency for this note (cents), and the section's (tuning + drift) now. */
  tendency = 0; sectionCents = 0;
  /** Vibrato phase, depth envelope, time since onset (samples). */
  private vib = 0; private vibEnv = 0; private age = 0;
  /** Valve half-way (leak bump), samples left and length. */
  private valveT = 0; private valveLen = 1; private leakBase = 0;
  /** Fatigue 0–1: slow, from effort; recovers in rests. */
  fatigue = 0;
  /** Breathiness and noise generator. */
  private noise = 1;
  private airLp = 0;
  private ctl = 0;
  /** Running level (for stealing, sleeping). */
  level = 0;
  /** This sample's outputs: radiated (through mute and radiator), mouthpiece sound, internal pressure. */
  out = 0; mouth = 0; inner = 0;
  /** Seat pan (−1…1), gain (folded players), the per-player angle offset. */
  pan = 0; gain = 1;
  /** Hand added for this note (natural horn). */
  private noteHand = 0;
  private style: Style;
  private steepAmt = 0;
  private dcIn = 0; private dcOut = 0;
  private lastChange: Change = 'same';

  constructor(readonly sampleRate: number, inst: Instrument, identity: AcousticIdentity, style: Style) {
    this.xdcK = 1 - Math.exp(-1 / (0.015 * sampleRate));
    this.dynK = 1 - Math.exp(-32 / (0.025 * sampleRate));
    this.inst = inst; this.identity = identity; this.style = style;
    this.bore = new Bore(sampleRate, 12);
    this.lips = new Lips(sampleRate);
    this.rad = new Radiator(sampleRate, { size: inst.bell, beaming: inst.beaming, angle: 0.5 });
    // The breath runs at a quarter of the sample rate (it moves slowly; its wobble is the costly part).
    this.breath = new BreathPerformer(sampleRate / BREATH_DIV, identity, { capacity: inst.capacity, inhale: inst.inhale, stability: style.stable });
    this.noise = identity.hash('air') || 1;
    this.configure(style);
  }

  /** A new instrument or identity for this seat (keeps what is ringing). */
  rebuild(inst: Instrument, identity: AcousticIdentity, style: Style): void {
    this.inst = inst; this.identity = identity;
    this.rad.set({ size: inst.bell, beaming: inst.beaming, angle: 0.5 });
    this.noise = identity.hash('air') || 1;
    this.configure(style);
  }

  /** Apply the device's settings (bore shape, bell load, breath). Cheap enough for any parameter change. */
  configure(style: Style): void {
    this.style = style;
    const i = this.inst; const id = this.identity; const L = style.load;
    const hp = style.handParam; const own = i.hand;
    const handBase = own > 0 ? (hp <= 50 ? (own * hp) / 50 : own + ((1 - own) * (hp - 50)) / 50) : Math.max(0, (hp - 50) / 50);
    const hand = clamp(handBase + this.noteHand, 0, 1);
    // The hand in the bell (horns), or a hand partly covering it (any other brass): a lower cutoff, more
    // reflection, a sharper edge; fully stopped, a nasal, buzzing tone.
    const handCut = 1 - 0.55 * hand;
    const shape: BoreShape = {
      cutoff: i.cutoff * style.cutoff * L.cutoff * handCut * (1 + id.spread('cutoff', 0, 0.04)),
      flare: clamp(i.flare + style.flare + L.flare + 0.3 * hand, 0.5, 1.6),
      reflect: clamp(i.reflect + style.reflect + L.reflect + 0.01 * hand + id.spread('reflect', 0, 0.002) - 0.01 * style.age, 0.85, 0.99),
      cup: i.cup * (1 + id.spread('cup', 0, 0.05)),
      cupQ: i.cupQ,
    };
    this.bore.configure(shape);
    // Radiation: through a mute, past a hand (a low-pass that closes with it).
    const sr = this.sampleRate;
    const handLp = hand > 0.02 ? 9000 * Math.pow(0.13, hand) : 0;
    const lp = L.lp > 0 ? (handLp > 0 ? Math.min(L.lp, handLp) : L.lp) : handLp;
    const pkDb = L.peakDb + (hand > 0.85 ? 10 * (hand - 0.85) / 0.15 : 0);
    this.useHp = L.hp > 0; this.usePk = pkDb !== 0; this.useLp = lp > 0;
    this.muted = this.useHp || this.usePk || this.useLp;
    if (L.hp > 0) this.hp.highpass(L.hp, 0.7, sr); else this.hp.highpass(5, 0.7, sr);
    this.pk.peaking(L.peakHz, L.peakQ, pkDb, sr);
    if (lp > 0) this.lp.lowpass(lp, 0.75, sr); else this.lp.lowpass(0.45 * sr, 0.7, sr);
    this.muteGain = L.gain * (1 - 0.5 * hand * hand);
    this.steep.os = style.os;
    // Long cylindrical tubing steepens soonest (trombone, trumpet); a conical bore needs more level, but
    // at fff it too turns brassy (cuivré), and a stopped horn sooner.
    this.steepAmt = (0.3 + 0.7 * clamp(i.cylinder + style.cylinder, 0, 1)) * style.steep * (1 + 1.5 * Math.max(0, hand - 0.8));
    const t = this.breath as unknown as Tunable;
    t.stability = clamp(style.stable + id.spread('breath-stability', 0, 0.05), 0, 1);
    this.x0 = i.lip.x0 * style.aperture * (1 + id.spread('aperture', 0, 0.06));
    this.vibMul = 1 + 0.05 * id.bipolar('vib-rate');
    this.leakBase = 0.004 * style.age * style.age;
    this.retuneLips();
    if (this.fing) this.bore.tune(this.boreHz(), this.fing.n);
  }

  /** Breath capacity and inhalation from the PLAYER page (scales of the instrument's own). */
  lungs(reserve: number, inhale: number): void {
    const t = this.breath as unknown as Tunable;
    t.capacity = Math.max(1, this.inst.capacity * reserve * (1 + this.identity.spread('breath-capacity', 0, 0.1)));
    t.inhale = Math.max(0.1, this.inst.inhale * inhale);
  }

  /** The frequency the bore is tuned to: the note's, moved by the tuning slide and the player's slot tendency. */
  private boreHz(): number { return this.hz * Math.pow(2, (this.style.slide + this.tendency) / 1200); }

  private lipCentre(hz: number): number {
    const i = this.inst; const s = this.style;
    // High in the series the resonances crowd together: the lips sit closer to the note to hold it.
    const n = this.fing?.n ?? 2;
    const ratio = i.lip.ratio + (0.97 - i.lip.ratio) * clamp((n - 4) / 6, 0, 1);
    return hz * ratio * Math.pow(2, (s.tension * 30 + this.identity.spread('lip', this.fing?.n ?? 0, 6) * (0.4 + s.life)) / 1200);
  }

  private retuneLips(): void {
    const s = this.style;
    const q = this.inst.lip.q * s.lipQ;
    this.applied = this.centre;
    this.lips.set(this.lipHz * Math.pow(2, this.centre / 1200), q, this.inst.lip.comp * s.compliance * (1 - 0.15 * this.fatigue * s.effort));
  }

  /** Begin (or move to) a note. `delay` samples before it speaks (ensemble timing, a delayed onset). */
  play(hz: number, dyn: number, onset: Onset, reg: number, seed: number, delay: number): void {
    const legato = this.phase === 2 && (onset === 'legato' || onset === 'glissando');
    this.pending = { hz, dyn, onset, reg, seed, legato };
    this.wait = Math.max(0, Math.round(delay));
    if (this.wait === 0) this.begin();
    else if (this.phase === 0 || this.phase === 3) this.phase = 1;
  }

  /** How the last move changed the instrument (for reports). */
  get moved(): Change { return this.lastChange; }

  private begin(): void {
    const p = this.pending; const s = this.style; const sr = this.sampleRate;
    const prev = this.fing;
    const wasBlowing = this.phase === 2 && this.breath.blowing;
    const f = finger(this.inst, p.hz, prev);
    this.lastChange = prev && wasBlowing ? change(prev, f, this.inst) : 'same';
    this.hz = p.hz; this.fing = f; this.dyn = p.dyn; this.dynTarget = -1;
    // Natural horn: the hand lowers a partial onto the pitch (more hand, darker and more stopped).
    const needHand = this.inst.natural ? clamp(-f.cents / 100, 0, 1) * 0.6 : 0;
    if (needHand !== this.noteHand) { this.noteHand = needHand; this.configure(s); }
    // The player's slot tendency: an uneven slot (worn instruments, LIFE) and the partial's own tuning
    // only partly corrected by the lips.
    this.tendency = this.identity.spread('slot', f.n * 16 + f.semis, 3 + 8 * s.age) * (0.3 + s.life) + f.cents * 0.12 * (1 - s.stable * 0.5);
    const ms = p.legato ? (this.lastChange === 'valve' ? this.inst.action * s.actionScale : this.lastChange === 'slide' || p.onset === 'glissando' ? this.inst.action * s.actionScale * (1 + Math.abs((prev?.semis ?? 0) - f.semis) / 3) : 0) : 0;
    this.bore.tune(this.boreHz(), f.n, ms);
    if (p.legato && this.lastChange === 'valve') { this.valveLen = this.valveT = Math.max(1, Math.round((ms / 1000) * sr * 1.6)); }
    // Lips: a slur moves their tension over SLUR ms; a fresh note sets it (soft notes start a little
    // under the slot and settle, unstable ones further).
    this.lipTarget = this.lipCentre(p.hz);
    const unstable = p.onset === 'unstable' ? 0.06 : 0;
    if (p.legato) {
      this.lipGlide = 1 - Math.exp(-1 / Math.max(1, (s.slurMs / 1000) * sr / 32));
      this.hold = Math.round((s.slurMs / 1000) * sr * 2);
    } else {
      const settle = (0.015 + 0.03 * (1 - p.dyn) * (1 - s.stable)) * (1 + 4 * unstable / 0.06) + Math.abs(this.identity.spread('settle', 0, 0.01));
      this.lipHz = this.lipTarget * (1 - settle);
      this.lipGlide = 1 - Math.exp(-1 / Math.max(1, (0.04 + 0.1 * (1 - p.dyn)) * sr / 32));
      this.hold = Math.round(0.02 * sr);
      if (!wasBlowing) {
        this.corr *= 0.5; this.lastCross = -1; this.amp = 0; this.support = 1 + (this.support - 1) * 0.5;
        // The note's own noise and control clock (an onset sounds the same wherever it falls, §15.1).
        this.noise = (p.seed | 1) >>> 0; this.ctl = 0;
      }
    }
    this.retuneLips();
    // Breath: a fresh onset or carrying on (legato).
    this.breath.start(p.dyn, p.reg, {}, p.seed);
    this.bdiv = BREATH_DIV - 1;
    // Onset shape (§12.6): tongue gate, pressure shaping, accent.
    const tongue = s.tongue;
    const hard = clamp(0.2 + 0.8 * tongue, 0, 1);
    this.accent = 0; this.shape = 1; this.shapeTarget = 1;
    switch (p.onset) {
      case 'legato': case 'glissando':
        if (!wasBlowing) { this.gateTo(2 + 8 * (1 - hard)); }
        break;
      case 'air':
        this.shape = 0; this.shapeK = 1 - Math.exp(-1 / ((0.12 + 0.18 * (1 - p.dyn)) * sr));
        break;
      case 'breath':
        this.shape = 0; this.shapeK = 1 - Math.exp(-1 / (0.05 * sr));
        break;
      case 'soft':
        this.gateTo(6 + 10 * (1 - hard), wasBlowing ? 0.012 : 0);
        this.accent = 0.08 * hard;
        break;
      case 'accent':
        this.gateTo(1.2, wasBlowing ? 0.03 : 0.004);
        this.accent = 0.35 + 0.45 * hard;
        break;
      case 'immediate':
        this.gateTo(0.8, wasBlowing ? 0.025 : 0.003);
        this.accent = 0.2 + 0.25 * hard;
        break;
      case 'delayed':
        this.shape = 0; this.shapeK = 1 - Math.exp(-1 / (0.1 * sr));
        this.gateTo(5, 0.06);
        break;
      case 'unstable':
        this.gateTo(4 + 6 * (1 - hard), wasBlowing ? 0.02 : 0);
        this.accent = 0.05;
        break;
      default: // tongued
        this.gateTo(1.5 + 5 * (1 - hard), wasBlowing ? 0.02 + 0.015 * (1 - hard) : 0.002);
        this.accent = (0.1 + 0.25 * hard) * p.dyn;
    }
    this.accentK = Math.exp(-1 / ((0.05 + 0.05 * (1 - hard)) * sr));
    this.age = 0;
    this.vibEnv = 0;
    this.phase = 2;
  }

  /** Close the lips with the tongue for `hold` s, then open them over `ms` (a "t" or a "d"). */
  private gateTo(ms: number, hold = 0): void {
    const sr = this.sampleRate;
    this.gateHold = Math.round(hold * sr);
    if (this.gateHold > 0 || this.phase !== 2) this.gate = 0;
    this.gateRate = 1 / Math.max(1, (ms / 1000) * sr);
  }

  /** Expression while sounding (§6.3). */
  /** Expression while the note sounds: the player follows it over about 25 ms (no steps from automation). */
  express(dyn: number): void { this.dynTarget = dyn; }
  private dynTarget = -1;

  /** Let go (the air stops; the tube rings out). */
  release(): void {
    if (this.phase === 1) { this.phase = this.breath.blowing ? 2 : 0; if (this.phase === 0) { this.note = -1; return; } }
    if (this.phase === 2 || this.phase === 4) { this.breath.stop(); this.phase = 3; }
    this.note = -1;
  }

  /** A breath in the middle of a long note (§12.9, §12.10): out, inhale, back in gently. */
  takeBreath(): void {
    if (this.phase !== 2) return;
    this.breath.stop(); this.breath.breathe();
    this.phase = 4;
    this.wait = Math.round((0.18 + 0.5 * (this.breath as unknown as { inhale: number }).inhale) * this.sampleRate);
    this.pending = { hz: this.hz, dyn: this.dyn, onset: 'breath', reg: this.pending.reg, seed: this.pending.seed, legato: false };
  }

  get speaking(): boolean { return this.phase === 2; }
  get busy(): boolean { return this.phase !== 0 || !this.bore.idle || this.level > 1e-7; }

  /** Forget the performer's state (a project load): rested, no slot memory, intonation reset. */
  /** A silent sample. After a long enough silence the player has their breath back and has forgotten the
   * last note's lip setting, so a note far from the last starts from scratch (§15.1). */
  rest(): void {
    if (this.forgetAtRest) { this.forgetAtRest = false; this.forget(); }
    if (++this.idle === Math.round(REST * this.sampleRate)) this.forget();
  }
  /** Forget at the next silent sample (after a state restore). */
  forgetAtRest = false;

  forget(): void {
    this.breath.reset(); this.bp = 0; this.bdiv = BREATH_DIV - 1; this.fatigue = 0; this.corr = 0; this.centre = 0; this.support = 1; this.bad = 0; this.fing = null; this.lastCross = -1; this.amp = 0; this.xm = 0; this.prevX = 0; this.clock = 0;
    this.tendency = 0; this.hold = 0; this.xdc = 0;
    if (this.noteHand !== 0) { this.noteHand = 0; this.configure(this.style); }
  }

  silence(): void {
    this.bore.clear(); this.lips.clear(); this.xdc = 0; this.steep.clear(); this.rad.reset(); this.hp.clear(); this.pk.clear(); this.lp.clear();
    this.breath.reset(); this.phase = 0; this.note = -1; this.wait = 0; this.level = 0; this.delta = 0; this.gate = 1; this.accent = 0;
    this.corr = 0; this.centre = 0; this.support = 1; this.bad = 0; this.xm = 0; this.prevX = 0; this.lastCross = -1; this.clock = 0; this.amp = 0; this.airLp = 0; this.dcIn = 0; this.dcOut = 0;
    this.out = this.mouth = this.inner = 0; this.fatigue = 0; this.valveT = 0; this.vibEnv = 0;
  }

  /** One sample. Leaves the radiated sound in `out`, the mouthpiece's own sound in `mouth`. */
  tick(): void {
    const s = this.style;
    if (this.phase === 0 && this.bore.idle && this.delta === 0) {
      this.out = this.mouth = this.inner = 0;
      this.rest();
      return;
    }
    this.idle = 0;
    if (this.wait > 0 && --this.wait === 0) this.begin();
    const sr = this.sampleRate;
    // Control rate (every 32 samples, on the player's own counter): lips glide, vibrato envelope, fatigue.
    if (++this.ctl >= 32) {
      this.ctl = 0;
      // The player also finds the centre of the slot: lips drift toward where the tube needs least
      // correction (bounded, so they never leave the resonance they are on).
      if (this.phase === 2 && this.amp < 0.01 && this.age > 0.04 * sr && this.breath.pressure > 0.6 * this.dyn) this.support = Math.min(5, this.support * 1.004);
      if (this.phase === 2 && this.hold <= 0 && this.amp > 0.01) this.centre = clamp(this.centre + (this.corr > 30 ? 0.3 : this.corr < -30 ? -0.3 : 0), -60, 60);
      if (this.dynTarget >= 0) {
        if (this.phase !== 2) this.dynTarget = -1;
        else {
          this.dyn += (this.dynTarget - this.dyn) * this.dynK;
          if (Math.abs(this.dynTarget - this.dyn) < 1e-4) { this.dyn = this.dynTarget; this.dynTarget = -1; }
          this.breath.setDynamic(this.dyn);
        }
      }
      if (this.lipHz !== this.lipTarget || this.centre !== this.applied) {
        this.lipHz += (this.lipTarget - this.lipHz) * this.lipGlide;
        if (Math.abs(this.lipHz - this.lipTarget) < 1e-3 * this.lipTarget) this.lipHz = this.lipTarget;
        this.retuneLips();
      }
      const blowing = this.phase === 2;
      const e = this.breath.effort;
      this.fatigue += blowing ? (e * e * 0.004 - this.fatigue * 0.0005) * s.effort : -this.fatigue * 0.003 * s.recover;
      if (this.fatigue < 1e-6) this.fatigue = 0;
      this.vibEnv = blowing && this.age > s.vibDelay * sr ? Math.min(1, this.vibEnv + 32 / (0.4 * sr)) : Math.max(0, this.vibEnv - 32 / (0.1 * sr));
    }
    this.age++;
    if (++this.bdiv >= BREATH_DIV) { this.bdiv = 0; this.bp = this.breath.next(); }
    let p = this.bp;
    // Onset pressure shaping and accent.
    if (this.shape !== this.shapeTarget) { this.shape += (this.shapeTarget - this.shape) * this.shapeK; if (this.shapeTarget - this.shape < 1e-4) this.shape = this.shapeTarget; }
    if (this.accent > 1e-5) this.accent *= this.accentK; else this.accent = 0;
    // Tongue: closed for `gateHold`, then the lips are released.
    if (this.gateHold > 0) this.gateHold--;
    else if (this.gate < 1) this.gate = Math.min(1, this.gate + this.gateRate);
    const pm = p > 0 ? this.support * s.pressure * (0.03 * Math.min(1, p / 0.03) + 2.2 * p * p) * this.style.load.resistance * (0.25 + 0.75 * this.shape) * (1 + this.accent) * (1 + 0.15 * this.fatigue * s.effort) : 0;
    // Pitch: the ear's correction (lipping the slot), the section's tuning and drift, vibrato.
    let cents = this.corr + this.sectionCents;
    if (this.vibEnv > 0) {
      this.vib += (s.vibRate * this.vibMul) / sr;
      if (this.vib >= 1) this.vib -= 1;
      const v = this.vib; const tri = v < 0.5 ? 4 * v - 1 : 3 - 4 * v; // a smooth-enough lip vibrato: triangle, shaped
      cents += s.vibDepth * this.vibEnv * tri * (1.5 - 0.5 * tri * tri);
    }
    // 2^(−cents/1200) by its series (within 0.01 cent at ±100 cents).
    const xc = cents * -5.776226504666211e-4;
    this.bore.scale = 1 + xc * (1 + xc * (0.5 + xc * (1 / 6 + xc / 24)));
    if (this.valveT > 0) { this.valveT--; const u = 1 - this.valveT / this.valveLen; this.bore.leak = this.leakBase + 0.45 * Math.sin(Math.PI * u) * (0.6 + 0.6 * s.age); } else this.bore.leak = this.leakBase;
    // Air: turbulence at the lips, proportional to flow.
    let nz = this.noise; nz ^= nz << 13; nz >>>= 0; nz ^= nz >>> 17; nz ^= nz << 5; nz >>>= 0; this.noise = nz;
    const white = nz / 2147483648 - 1;
    // The lips and the bore, coupled both ways.
    const pr = this.bore.arrive();
    const x = this.lips.process(this.delta);
    // The embouchure holds the aperture against the breath: the muscles take up most of the lips' slow
    // (blown-open) displacement, which keeps the lips in their small-opening range at high pressure. (The
    // buzz keeps about the same shape at every level; brightness with dynamics comes from steepening.)
    this.xdc += (x - this.xdc) * this.xdcK;
    // Opening: rest aperture plus displacement, closed by the tongue; the lips meet softly (tissue, not
    // edges: within ±SOFT of closing the opening narrows smoothly), and stretch only so far.
    let h = (this.x0 + x - HOLD * this.xdc) * this.gate;
    h = h <= -SOFT ? 0 : h >= SOFT ? h : ((h + SOFT) * (h + SOFT)) / (4 * SOFT);
    if (h > 2) h = 2;
    const d0 = pm - 2 * pr;
    const u = lipFlow(h, d0);
    this.delta = d0 - u;
    if (pm === 0 && Math.abs(this.delta) < 1e-12 && Math.abs(x) < 1e-12) this.delta = 0;
    const turb = white * u * s.air * (0.04 + 0.08 * (1 - this.gate));
    this.bore.inject(pr + u + turb);
    // Intonation by ear (§12.3 stable pitch centres): the lips' upward zero crossings measure the period,
    // and the player bends the note toward the pitch they hear in their head. A real player does this
    // with the lips and the air; here it moves the slot itself (the resonance the lips sit on), which keeps
    // the lips in their stable region however the tube pulls them.
    this.xm += (x - this.xm) * 0.002;
    const xv = x - this.xm;
    const ax = xv < 0 ? -xv : xv;
    this.amp += (ax - this.amp) * 0.001;
    this.clock++;
    if (this.prevX < 0 && xv >= 0) {
      const t = this.clock - 1 + this.prevX / (this.prevX - xv);
      if (this.lastCross >= 0 && this.hold <= 0 && this.amp > 0.002 && this.phase === 2) {
        const period = t - this.lastCross;
        const want = sr / (this.hz * Math.pow(2, (this.tendency + this.sectionCents) / 1200));
        // Half the distance to the next partial either side: beyond it, the note is on another resonance.
        const n = this.fing?.n ?? 2; const win = n / (n - 0.5);
        if (period > want / win && period < want * win) {
          const err = clamp(1200 * Math.log2(period / want), -40, 40);
          this.corr = clamp(this.corr + err * (0.05 + 0.1 * s.stable), -60, 60);
          this.bad = 0;
        } else if (++this.bad > 8) {
          // Cracked onto another partial: the player hears it and re-centres the note (a quick re-attack).
          this.bad = 0; this.corr = 0; this.centre = 0; this.lipHz = this.lipTarget; this.retuneLips();
          this.gateTo(3, 0.006); this.hold = Math.round(0.03 * sr);
        }
      }
      this.lastCross = t;
    }
    if (this.hold > 0) this.hold--;
    this.prevX = xv;
    // What leaves the bell: steepened at high level, through the mute or past the hand, radiated.
    let y: number;
    if (this.steepAmt > 0) { this.steep.amount = this.steepAmt * STEEP; y = this.bore.transmit(this.steep.process(this.bore.atBell)); }
    else y = this.bore.radiated();
    if (this.muted) { if (this.useHp) y = this.hp.process(y); if (this.usePk) y = this.pk.process(y); if (this.useLp) y = this.lp.process(y); }
    y = this.rad.process(y) * this.muteGain;
    // DC: the radiated wave carries the mean flow; a bell does not radiate DC.
    this.dcOut = y - this.dcIn + 0.9985 * this.dcOut; this.dcIn = y;
    if (this.dcOut > -1e-15 && this.dcOut < 1e-15) this.dcOut = 0;
    this.out = this.dcOut * this.gain;
    // The mouthpiece's own sound (heard at once: the onset lands on its sample): buzz leak and air.
    this.airLp += (white * u - this.airLp) * 0.5;
    this.mouth = (0.04 * u * (0.5 + 0.5 * this.gate) + (white * u - this.airLp) * (0.02 + 0.2 * s.air)) * this.gain;
    this.inner = this.bore.atBell;
    const a = (this.out < 0 ? -this.out : this.out) + (this.mouth < 0 ? -this.mouth : this.mouth);
    this.level += (a - this.level) * 0.001;
    // Once the air has stopped the lips part from the mouthpiece and the tube rings down quickly.
    this.bore.damp = this.phase === 3 && !this.breath.blowing && this.breath.pressure === 0 ? 0.02 : 0;
    if (this.phase === 3 && !this.breath.blowing && this.breath.pressure === 0 && (this.bore.idle || this.level < 1e-6)) {
      if (this.level < 1e-6) { this.bore.clear(); this.rad.reset(); this.hp.clear(); this.pk.clear(); this.lp.clear(); this.level = 0; this.phase = 0; this.lips.clear(); this.xdc = 0; this.delta = 0; this.steep.clear(); this.dcIn = this.dcOut = 0; this.airLp = 0; }
    }
  }
}

