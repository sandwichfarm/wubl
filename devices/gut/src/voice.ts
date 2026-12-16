import { Exciter, OrganicModulator, Waveguide } from '@wubl/device';

/** History of the wave at the bridge, for the pickup taps (longest tap: 0.45 of a 25 Hz period at 96 kHz). */
export const HIST = 4096;
const HMASK = HIST - 1;
/** Voice control runs every this many samples (an absolute per-voice count: block size never matters). */
export const TICK = 16;

/**
 * One physical string (§10.3): a stiff waveguide plucked at a point (contact mode, so the plucking point
 * notches its partials), its own exciter, a finger that can rest on it (a dashpot at the contact point,
 * plus extra loss), a history of the wave at the bridge for the pickups, and the slow things a player
 * does to it: tension-modulation glide after a hard pluck, slides and hammer-ons that change its length
 * while it rings, a slight organic drift under a fretless finger.
 */
export class StringVoice {
  readonly wg: Waveguide;
  readonly exc: Exciter;
  readonly hist = new Float64Array(HIST);
  hw = 0;
  readonly wob: OrganicModulator;

  /** The note it sounds (-1 none), the string it is (index into the model's strings), extra (ghost) or physical. */
  note = -1;
  string = 0;
  ghost = false;
  held = false;
  /** Onset counter (for stealing among extras). */
  age = 0;
  /** The seed of the event it is sounding (mechanical sounds that follow it use it). */
  seed = 1;

  /** Open-string and current target frequency, Hz; glide in cents now and its per-tick decay. */
  fOpen = 55;
  f = 55;
  glide = 0;
  glideK = 1;
  wobCents = 0;
  /** Slide: from/to Hz, samples done and total, fret quantisation (fretted boards step through frets). */
  slFrom = 0; slTo = 0; slT = 0; slDur = 0; slFretted = false; slLast = 0;

  /** Extra loss (Waveguide.setDamping), now and target; finger dashpot α now and target. */
  damp = 0; dampT = 0;
  /** The damping and dashpot actually applied, following `damp` and `alpha` sample by sample (no steps). */
  dampSet = 0; alphaS = 0;
  /** The contact velocity through the fingertip (lowpassed). */
  cvl = 0;
  alpha = 0; alphaT = 0;
  /** Base damping while held (mutes, foam, palm). */
  dampBase = 0; alphaBase = 0;
  /** Contact damping for a few ms around a pluck on a ringing string (the finger stops it as it plucks). */
  contact = 0;
  /** Ticks since release (-1 while held), to lift the finger back to the open string. */
  since = -1;
  /** Per-sample gain of the excitation, and the leaky integrator that turns the finger's pulse into the
   * released displacement (harmonics falling about 6 dB per octave above `rho`'s corner, as a plucked
   * string's bridge force does). */
  eg = 0; ei = 0; rho = 0;
  /** The release: how fast the string slips off the finger, a one-pole lowpass on the pulse (coefficient, state). */
  ra = 1; rl = 0;
  /** Strum: samples until this string's pluck (-1 none). */
  wait = -1;
  /** Fret buzz level and its decay per tick; noise state. */
  buzz = 0; buzzK = 0; rs = 1;
  /** Displacement, its peak and the clipped part last sample (the buzz's fret collision). */
  dy = 0; dpk = 0; dov = 0;
  /** Pickup taps (samples behind the bridge wave), half-aperture, gains. */
  d1 = 0; d2 = 0; ap = 0; g1 = 0; g2 = 0;
  /** Bridge (body) and direct (mic) weights. */
  bg = 1; dg = 1;
  /** Running peak of the output (for stealing extras and for release noise). */
  peak = 0;
  tick = 0;

  constructor(readonly sampleRate: number) {
    this.wg = new Waveguide(sampleRate, 25, 8);
    this.exc = new Exciter(sampleRate, 30);
    this.wob = new OrganicModulator(sampleRate / TICK, { rate: 0.9, octaves: 2 });
  }

  /** Whether it needs computing at all. */
  busy(): boolean { return this.wait >= 0 || this.wg.active || this.exc.active || this.ei !== 0 || this.rl !== 0 || this.buzz > 0; }

  /** Read the bridge wave d samples ago (linear interpolation; d ≥ 1). */
  tap(d: number): number {
    const n = Math.floor(d); const f = d - n;
    const i = (this.hw - n) & HMASK;
    const a = this.hist[i]!; const b = this.hist[(i - 1) & HMASK]!;
    return a + (b - a) * f;
  }

  /** Update the slow controls (every TICK samples). Returns a fret crossed on a slide (or -1). */
  control(): number {
    let crossed = -1;
    let f = this.f;
    if (this.slDur > 0) {
      this.slT += TICK;
      const x = Math.min(1, this.slT / this.slDur);
      const s = x * x * (3 - 2 * x);
      // In semitones from the start; a fretted board steps through the frets (each step smoothed by the finger).
      const semis = 12 * Math.log2(this.slTo / this.slFrom);
      let at = semis * s;
      if (this.slFretted) {
        const k = Math.round(at);
        if (k !== this.slLast) { crossed = Math.abs(k); this.slLast = k; }
        at = k + (at - k) * 0.35;
      }
      f = this.slFrom * Math.pow(2, at / 12);
      if (x >= 1) { this.slDur = 0; f = this.slTo; this.f = this.slTo; }
    }
    if (this.glide !== 0) { this.glide *= this.glideK; if (Math.abs(this.glide) < 0.01) this.glide = 0; }
    const cents = this.glide + (this.wobCents !== 0 ? this.wobCents * this.wob.next() : 0);
    this.wg.setFrequency(cents === 0 ? f : f * Math.pow(2, cents / 1200));
    // Damping moves continuously toward its target (a mute is a gesture, never a cut).
    // Settling onto the string takes a few milliseconds (time constant ≈ 4 ms); lifting off is quicker.
    this.damp += (this.dampT - this.damp) * (this.dampT > this.damp ? 0.08 : 0.35);
    this.alpha += (this.alphaT - this.alpha) * (this.alphaT > this.alpha ? 0.08 : 0.3);
    if (this.contact > 0) this.contact--;
    if (this.buzz > 0) { this.buzz *= this.buzzK; if (this.buzz < 1e-5) this.buzz = 0; }
    if (this.since >= 0) this.since++;
    return crossed;
  }

  clear(): void {
    this.wg.clear(); this.exc.clear(); this.hist.fill(0); this.hw = 0; this.ei = 0; this.rl = 0;
    this.note = -1; this.held = false; this.wait = -1; this.glide = 0; this.slDur = 0; this.buzz = 0; this.peak = 0; this.dy = 0; this.dpk = 0; this.dov = 0;
    this.damp = 0; this.dampT = 0; this.dampSet = 0; this.alphaS = 0; this.cvl = 0; this.alpha = 0; this.alphaT = 0; this.contact = 0; this.since = -1; this.tick = 0;
    this.wg.setDamping(0);
  }
}
