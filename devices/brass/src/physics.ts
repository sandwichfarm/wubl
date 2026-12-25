import { FractionalDelay } from '@wubl/device';

/**
 * The sound-producing physics of one brass player (LI-001 §12.2–12.5): a pair of lips at the mouthpiece
 * of a bore, coupled both ways. Allocation-free per sample.
 *
 * **Bore.** One loop of delay: the pressure wave leaves the mouthpiece, travels to the bell and back.
 * The bell reflects low frequencies and lets high ones out (`bell`: a second-order low-pass at the bell's
 * cutoff, sharper for a fast flare, scaled by the wall losses of the tube), so the impedance peaks the
 * lips see weaken with frequency and vanish above the cutoff, as they do on real instruments; what the
 * bell does not reflect is radiated. The mouthpiece cup (`cup`, a low-pass at its popping frequency,
 * passive) takes the top off what the lips inject. The loop is tuned so the resonance the lips play on
 * lands exactly on the wanted pitch, every filter's phase delay at that frequency included. The bore's
 * resonances form a harmonic series of the tube's fundamental (flare and mouthpiece bring a real bore's
 * close to one; the filters bend the higher ones a few cents, as on a real horn); valves and the slide
 * change the tube's length, so a note is partial `n` of a tube.
 *
 * **Lips.** A mass on a spring, outward striking: the pressure across them (mouth minus mouthpiece)
 * pushes them open. The mouthpiece pressure includes the wave returning from the bell, so the bore drives
 * the lips as much as the lips drive the bore (§12.2). The flow through the opening follows Bernoulli and
 * is solved exactly against the bore's impedance each sample. The lips oscillate a little above their own
 * resonance, so their tension selects which bore resonance sounds (the register), and the playing
 * frequency is a compromise between lips and bore (lipping). The opening is limited and the flow is
 * bounded by √(mouth pressure), so with a lossy loop the system cannot run away.
 *
 * **Steepening.** At high levels the wave travelling down a cylindrical bore steepens (sound travels
 * faster at higher pressure), the brassy edge of a fortissimo trombone or trumpet (Hirschberg et al. 1996).
 * Modelled on the radiated wave as an amplitude-dependent delay, oversampled ×2 at PLAY and RENDER so the
 * harmonics it creates do not alias.
 */

const TAU = 2 * Math.PI;
const flush = (x: number): number => (x > -1e-18 && x < 1e-18 ? 0 : x);

/** Phase delay (samples) of y = a·x + (1 − a)·y₋₁ at ω. */
export function onePoleDelay(a: number, w: number): number {
  const c = 1 - a;
  return Math.atan2(c * Math.sin(w), 1 - c * Math.cos(w)) / w;
}

/** Phase delay (samples) of a biquad (b0 + b1 z⁻¹ + b2 z⁻²)/(1 + a1 z⁻¹ + a2 z⁻²) at ω. */
export function biquadDelay(b0: number, b1: number, b2: number, a1: number, a2: number, w: number): number {
  const c1 = Math.cos(w); const s1 = Math.sin(w); const c2 = Math.cos(2 * w); const s2 = Math.sin(2 * w);
  const nr = b0 + b1 * c1 + b2 * c2; const ni = -(b1 * s1 + b2 * s2);
  const dr = 1 + a1 * c1 + a2 * c2; const di = -(a1 * s1 + a2 * s2);
  let ph = Math.atan2(ni, nr) - Math.atan2(di, dr);
  while (ph > 0) ph -= TAU;
  while (ph < -TAU) ph += TAU;
  return -ph / w;
}

function biquadMag(b0: number, b1: number, b2: number, a1: number, a2: number, w: number): number {
  const c1 = Math.cos(w); const s1 = Math.sin(w); const c2 = Math.cos(2 * w); const s2 = Math.sin(2 * w);
  const nr = b0 + b1 * c1 + b2 * c2; const ni = -(b1 * s1 + b2 * s2);
  const dr = 1 + a1 * c1 + a2 * c2; const di = -(a1 * s1 + a2 * s2);
  return Math.hypot(nr, ni) / Math.max(1e-12, Math.hypot(dr, di));
}

/** A biquad with its state; coefficients normalised (a0 = 1). */
export class Bq {
  b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0;
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  /** RBJ low-pass at `hz`, quality `q`, scaled so its peak gain is `peak` (≤ 1 keeps it passive). */
  lowpass(hz: number, q: number, sr: number, peak = 1): this {
    const w = (TAU * Math.max(20, Math.min(0.45 * sr, hz))) / sr; const al = Math.sin(w) / (2 * Math.max(0.3, q)); const cw = Math.cos(w);
    const a0 = 1 + al;
    this.b0 = (1 - cw) / 2 / a0; this.b1 = (1 - cw) / a0; this.b2 = this.b0;
    this.a1 = (-2 * cw) / a0; this.a2 = (1 - al) / a0;
    let pk = 1;
    for (let k = 0; k <= 40; k++) { const ww = w * (0.3 + k / 20); if (ww < Math.PI) pk = Math.max(pk, this.mag(ww)); }
    const g = peak / pk; this.b0 *= g; this.b1 *= g; this.b2 *= g;
    return this;
  }
  /** RBJ peaking band at `hz` with gain `db`. */
  peaking(hz: number, q: number, db: number, sr: number): this {
    const A = Math.pow(10, db / 40); const w = (TAU * Math.max(20, Math.min(0.45 * sr, hz))) / sr; const al = Math.sin(w) / (2 * Math.max(0.2, q)); const cw = Math.cos(w);
    const a0 = 1 + al / A;
    this.b0 = (1 + al * A) / a0; this.b1 = (-2 * cw) / a0; this.b2 = (1 - al * A) / a0; this.a1 = (-2 * cw) / a0; this.a2 = (1 - al / A) / a0;
    return this;
  }
  /** RBJ high-pass. */
  highpass(hz: number, q: number, sr: number): this {
    const w = (TAU * Math.max(5, Math.min(0.45 * sr, hz))) / sr; const al = Math.sin(w) / (2 * Math.max(0.3, q)); const cw = Math.cos(w);
    const a0 = 1 + al;
    this.b0 = (1 + cw) / 2 / a0; this.b1 = -(1 + cw) / a0; this.b2 = this.b0; this.a1 = (-2 * cw) / a0; this.a2 = (1 - al) / a0;
    return this;
  }
  mag(w: number): number { return biquadMag(this.b0, this.b1, this.b2, this.a1, this.a2, w); }
  delay(w: number): number { return biquadDelay(this.b0, this.b1, this.b2, this.a1, this.a2, w); }
  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y > -1e-18 && y < 1e-18 ? 0 : y;
    return this.y1;
  }
  get last(): number { return this.y1; }
  clear(): void { this.x1 = this.x2 = this.y1 = this.y2 = 0; }
}

/** What shapes a bore's impedance and radiation. */
export interface BoreShape {
  /** Bell cutoff, Hz: above it the bell radiates rather than reflects. */
  readonly cutoff: number;
  /** Sharpness of the cutoff (Q of the bell's reflection low-pass), 0.5–1.2: a fast flare is sharper. */
  readonly flare: number;
  /** Reflection at low frequency per round trip (wall losses), 0.8–0.995. */
  readonly reflect: number;
  /** Mouthpiece popping frequency, Hz, and its Q. */
  readonly cup: number;
  readonly cupQ: number;
}

/** The air column: a tuned loop with a bell and a mouthpiece cup. */
/** Corner of the bore's DC trap (Hz): well under the lowest pedal note. */
const DC_HZ = 4;
/** How close to a shock (a vertical front) steepening may bring the wave. */
const SHOCK = 0.95;

export class Bore {
  private readonly line: FractionalDelay;
  /** Loop delay now and its target (samples); glide coefficient per sample. */
  delay = 100; target = 100; private glide = 1;
  private readonly bell = new Bq();
  /** The same bell for the wave on its way out (after steepening): what it does not reflect radiates. */
  private readonly out = new Bq();
  private readonly cup = new Bq();
  private gBell = 0.95;
  /** Extra reflection loss (valve half-open, a hand, a mute's resistance), 0…1 of the wave. */
  leak = 0;
  private hpA = 0.999; private hpX = 0; private hpY = 0;
  /** Extra loss per round trip once the player has stopped blowing (lips parted, mouthpiece open). */
  damp = 0;
  /** Multiplies the loop delay this sample (vibrato, intonation): 2^(−cents/1200). */
  scale = 1;
  /** The wave arriving at the bell this sample, and the part reflected back toward the lips. */
  atBell = 0; reflected = 0;
  private quiet = 0;
  idle = true;

  constructor(readonly sampleRate: number, lowestHz = 14) {
    this.line = new FractionalDelay(Math.ceil(sampleRate / lowestHz) + 8);
  }

  /** Set the bell and mouthpiece (keeps the wave in the tube). */
  configure(s: BoreShape): void {
    const sr = this.sampleRate;
    this.bell.lowpass(s.cutoff, s.flare, sr, 1);
    this.out.lowpass(s.cutoff, s.flare, sr, 1);
    this.cup.lowpass(s.cup, s.cupQ, sr, 1);
    this.gBell = Math.max(0.5, Math.min(0.995, s.reflect));
    this.hpA = Math.exp((-TAU * DC_HZ) / sr);
  }

  /** Loop gain at `hz` (how strong the impedance peak there is). */
  gain(hz: number): number { const w = (TAU * hz) / this.sampleRate; return this.gBell * this.bell.mag(w) * this.cup.mag(w); }

  /** Loop delay (samples) that puts resonance `n` exactly at `hz`. */
  delayFor(hz: number, n: number): number {
    const w = (TAU * hz) / this.sampleRate;
    // The DC trap's phase lead (it shortens the loop slightly at low partials).
    const a = this.hpA;
    const re = (1 - Math.cos(w)) * (1 - a * Math.cos(w)) + Math.sin(w) * (-a * Math.sin(w)) * -1;
    const im = Math.sin(w) * (1 - a * Math.cos(w)) - (1 - Math.cos(w)) * a * Math.sin(w);
    const hpDelay = -Math.atan2(im, re) / w;
    return Math.max(4, Math.min(this.line.capacity - 4, (n * this.sampleRate) / hz - this.bell.delay(w) - this.cup.delay(w) - hpDelay));
  }

  /** Retune: `ms` 0 jumps (keeping the wave), otherwise glides (a slide, a valve moving). */
  tune(hz: number, n: number, ms = 0): void {
    this.target = this.delayFor(hz, n);
    if (ms <= 0) { this.delay = this.target; this.glide = 1; } else this.glide = 1 - Math.exp(-1 / ((ms / 1000) * this.sampleRate));
  }

  /** The wave coming back to the lips now (call once per sample, before `inject`). */
  arrive(): number {
    if (this.idle) { this.atBell = 0; this.reflected = 0; return 0; }
    this.delay += (this.target - this.delay) * this.glide;
    const y = this.line.read(this.delay * this.scale);
    this.atBell = y;
    const r = this.bell.process(y) * this.gBell * (1 - this.leak) * (1 - this.damp);
    // The tube holds no standing mean pressure (the mean flow leaves through the bell): a DC trap.
    this.hpY = this.hpA * (this.hpY + r - this.hpX); this.hpX = r;
    this.reflected = this.hpY;
    return this.reflected;
  }

  /** Send the wave leaving the lips through the cup into the tube. */
  inject(x: number): void {
    if (!Number.isFinite(x)) x = 0;
    if (this.idle) { if (x === 0) return; this.idle = false; }
    const y = this.cup.process(x);
    this.line.write(y);
    if (Math.abs(y) < 1e-9 && Math.abs(this.atBell) < 1e-9) {
      if (++this.quiet > this.delay + 64) this.clear();
    } else this.quiet = 0;
  }

  /** Radiated pressure this sample: what reached the bell and was not reflected. */
  radiated(): number { return this.atBell - this.bell.last * this.gBell; }

  /** The bell's transmission applied to `x`, the wave at the bell as it travelled (steepened). */
  transmit(x: number): number { return x - this.out.process(x) * this.gBell; }

  clear(): void {
    this.line.clear(); this.bell.clear(); this.out.clear(); this.cup.clear(); this.hpX = this.hpY = 0;
    this.atBell = this.reflected = 0; this.quiet = 0; this.idle = true; this.delay = this.target;
  }
}

/**
 * The lips: a mass on a spring (one degree of freedom, outward striking), pushed open by the pressure
 * across them. Displacement responds to force through a resonant low-pass with DC gain `compliance`
 * (1 / stiffness), centre `hz` (tension over mass) and quality `q` (damping), one sample late so the
 * lip–flow–bore system stays explicit.
 */
export class Lips {
  private b = 0; private a1 = 0; private a2 = 0;
  private f1 = 0; private y1 = 0; private y2 = 0;
  hz = 220;
  /** Displacement now. */
  y = 0;
  constructor(readonly sampleRate: number) {}
  set(hz: number, q: number, compliance: number): void {
    const sr = this.sampleRate;
    this.hz = Math.max(10, Math.min(0.4 * sr, hz));
    const w = (TAU * this.hz) / sr;
    const r = Math.exp((-Math.PI * this.hz) / (Math.max(0.5, q) * sr));
    this.a1 = 2 * r * Math.cos(w); this.a2 = r * r;
    this.b = (1 - this.a1 + this.a2) * compliance;
  }
  process(force: number): number {
    const y = this.b * this.f1 + this.a1 * this.y1 - this.a2 * this.y2;
    this.f1 = force; this.y2 = this.y1; this.y1 = flush(y);
    return (this.y = this.y1);
  }
  clear(): void { this.f1 = this.y1 = this.y2 = this.y = 0; }
}

/**
 * Bernoulli flow through the lip opening `h` against the mouthpiece, solved exactly with the bore's
 * characteristic impedance (1): with Δ₀ = p_mouth − 2·p₋, the flow u satisfies u = h·√|Δ₀ − u|·sgn.
 */
export function lipFlow(h: number, d0: number): number {
  if (h <= 0 || d0 === 0) return 0;
  const B = h * h;
  const a = d0 < 0 ? -d0 : d0;
  const u = (-B + Math.sqrt(B * B + 4 * B * a)) / 2;
  return d0 < 0 ? -u : u;
}

/** Half-band taps at odd offsets 1, 3, 5 (the centre is ½, even offsets are 0). */
const H1 = 0.30683; const H3 = -0.06958; const H5 = 0.01275;

/**
 * Nonlinear propagation: the wave read through a short delay that shrinks with its own pressure, so
 * crests arrive early and troughs late and the waveform steepens toward a shock. `amount` is the shift in
 * samples per unit of pressure (0: linear, and nearly free). With `os` 2 the delay runs at twice the
 * sample rate between half-band interpolation and decimation. The output is delayed by a constant 8
 * samples (×2) or 8 samples (×1) whatever `amount` is.
 */
export class Steepen {
  private readonly buf = new Float64Array(256);
  private w = 0;
  private readonly hx = new Float64Array(8);
  private readonly hu = new Float64Array(16);
  // Newest sample in each history. Single-rate processing pauses the 2× filter.
  private inputHead = 0;
  private outputHead = 0;
  amount = 0;
  os = 2;
  private slope = 0; private yPrev = 0; private tick = 0; private kLast = -1; private kScale = 1;
  /** Write `x`, then read the wave whose own pressure `y` puts it `center - k*y` samples back (each part
   * of the wave travels at a speed set by its own amplitude), solved by a fixed-point step. */
  private read(x: number, center: number, k: number): number {
    const b = this.buf; const L = b.length; const w = this.w;
    b[w] = x;
    this.w = w + 1 >= L ? 0 : w + 1;
    // A shock is as steep as the wave gets: past it the wave would overturn (fold over itself). The
    // steepness σ = k·(peak slope) approaches the shock smoothly, σ = S·tanh(k·slope/S), never past it.
    const sl = x - b[(w - 1 + L) % L]!;
    const as = sl < 0 ? -sl : sl;
    this.slope = as > this.slope ? as : this.slope * 0.9998;
    // (The tanh limit is worked out every 32 reads: the slope follower moves slowly.)
    if (++this.tick >= 32 || k !== this.kLast) {
      this.tick = 0; this.kLast = k;
      const sg = k * this.slope;
      this.kScale = sg > 1e-9 ? (SHOCK * Math.tanh(sg / SHOCK)) / sg : 1;
    }
    k *= this.kScale;
    const hi = 2 * center - 1;
    // One fixed-point step from the previous output (the wave moves little between samples).
    let y = this.yPrev;
    for (let it = 0; it < 1; it++) {
      let d = center - k * y;
      d = d < 1 ? 1 : d > hi ? hi : d;
      const n = Math.floor(d); const f = d - n;
      let i0 = w - n; if (i0 < 0) i0 += L;
      let i1 = i0 - 1; if (i1 < 0) i1 += L;
      y = b[i0]! + (b[i1]! - b[i0]!) * f;
    }
    this.yPrev = y;
    return y;
  }
  process(x: number): number {
    const h = this.hx;
    const i = this.inputHead = (this.inputHead - 1) & 7;
    h[i] = x;
    const sample = h[(i + 3) & 7]!;
    if (this.os <= 1) return this.read(sample, 48, this.amount);
    // Interpolate at offsets 3 and 2½ from the newest input.
    const mid = 2 * (H1 * (sample + h[(i + 2) & 7]!) + H3 * (h[(i + 4) & 7]! + h[(i + 1) & 7]!) + H5 * (h[(i + 5) & 7]! + x));
    const u = this.hu;
    const j = this.outputHead = (this.outputHead - 2) & 15;
    u[j + 1] = this.read(sample, 96, 2 * this.amount);
    u[j] = this.read(mid, 96, 2 * this.amount);
    // Decimate around the fifth previous half-sample.
    return 0.5 * u[(j + 5) & 15]! + H1 * (u[(j + 4) & 15]! + u[(j + 6) & 15]!)
      + H3 * (u[(j + 2) & 15]! + u[(j + 8) & 15]!) + H5 * (u[j] + u[(j + 10) & 15]!);
  }
  clear(): void {
    this.buf.fill(0); this.hx.fill(0); this.hu.fill(0);
    this.inputHead = this.outputHead = this.w = 0;
    this.slope = 0; this.yPrev = 0; this.tick = 0; this.kLast = -1; this.kScale = 1;
  }
}
