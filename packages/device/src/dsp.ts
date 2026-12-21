/** Small, allocation-free DSP building blocks for devices. All per-sample. */

export const midiToHz = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);
export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
/** Cheap tanh-shaped soft clip. */
export const softclip = (x: number): number => (x <= -3 ? -1 : x >= 3 ? 1 : (x * (27 + x * x)) / (27 + 9 * x * x));

/** One-pole parameter smoother (avoids zipper noise). `ms` is the ~63% time. */
export class Smoother {
  value: number;
  target: number;
  private a = 0;
  constructor(value: number, ms: number, sampleRate: number) {
    this.value = value;
    this.target = value;
    this.setTime(ms, sampleRate);
  }
  setTime(ms: number, sampleRate: number): void { this.a = ms <= 0 ? 1 : 1 - Math.exp(-1 / ((ms / 1000) * sampleRate)); }
  next(): number { this.value += (this.target - this.value) * this.a; return this.value; }
}

/** xorshift32 white noise in [-1, 1). Deterministic per seed (export equals playback). */
export class Noise {
  private s: number;
  constructor(seed = 0x9e3779b9) { this.s = (seed | 0) || 1; }
  next(): number {
    // XOR already produces a signed 32-bit word. Keep those bits through
    // the feedback loop and convert to unsigned only for the sample level.
    let s = this.s;
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    this.s = s;
    return (s >>> 0) / 2147483648 - 1;
  }
}

/** Linear-attack, exponential decay/release ADSR. Times in seconds. */
export class Adsr {
  sustain = 0.7;
  private attackTime = 0.005;
  private decayTime = 0.2;
  private releaseTime = 0.3;
  private step: number;
  private decayMultiplier: number;
  private releaseMultiplier: number;
  value = 0;
  stage: 0 | 1 | 2 | 3 | 4 = 0; // idle, attack, decay, sustain, release
  private readonly sr: number;
  constructor(sampleRate: number) {
    this.sr = sampleRate;
    this.step = 1 / Math.max(1, this.attackTime * sampleRate);
    this.decayMultiplier = coef(this.decayTime, sampleRate);
    this.releaseMultiplier = coef(this.releaseTime, sampleRate);
  }
  // Update coefficients on the exact sample a parameter changes. Each voice can
  // otherwise reuse them for thousands of samples between automation events.
  get attack(): number { return this.attackTime; }
  set attack(t: number) { this.attackTime = t; this.step = 1 / Math.max(1, t * this.sr); }
  get decay(): number { return this.decayTime; }
  set decay(t: number) { this.decayTime = t; this.decayMultiplier = coef(t, this.sr); }
  get release(): number { return this.releaseTime; }
  set release(t: number) { this.releaseTime = t; this.releaseMultiplier = coef(t, this.sr); }
  gate(on: boolean): void { this.stage = on ? 1 : this.stage === 0 ? 0 : 4; }
  kill(): void { this.stage = 0; this.value = 0; }
  get active(): boolean { return this.stage !== 0; }
  next(): number {
    switch (this.stage) {
      case 1: this.value += this.step; if (this.value >= 1) { this.value = 1; this.stage = 2; } break;
      case 2: this.value = this.sustain + (this.value - this.sustain) * this.decayMultiplier; if (this.value - this.sustain < 1e-4) { this.value = this.sustain; this.stage = 3; } break;
      case 3: this.value = this.sustain; break;
      case 4: this.value *= this.releaseMultiplier; if (this.value < 1e-5) { this.value = 0; this.stage = 0; } break;
    }
    return this.value;
  }
}
/** Per-sample multiplier reaching -60 dB in `t` seconds. */
export function coef(t: number, sr: number): number { return Math.exp(-6.9 / Math.max(1, t * sr)); }

/** Topology-preserving state-variable filter (Simper/Zavalishin). Outputs lp, bp, hp. */
export class Svf {
  lp = 0; bp = 0; hp = 0;
  private ic1 = 0; private ic2 = 0;
  private g = 0; private k = 1; private a1 = 0; private a2 = 0; private a3 = 0;
  private readonly sr: number;
  constructor(sampleRate: number) { this.sr = sampleRate; this.set(1000, 0.5); }
  /** `res` 0..1 (self-oscillation near 1). */
  set(cutoff: number, res: number): void {
    const fc = clamp(cutoff, 10, this.sr * 0.45);
    this.g = Math.tan((Math.PI * fc) / this.sr);
    this.k = 2 - 2 * clamp(res, 0, 0.98);
    this.a1 = 1 / (1 + this.g * (this.g + this.k));
    this.a2 = this.g * this.a1;
    this.a3 = this.g * this.a2;
  }
  process(x: number): void {
    const v3 = x - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    this.lp = v2; this.bp = v1; this.hp = x - this.k * v1 - v2;
  }
  /** Advance the integrators and return the low-pass sample. Use process() to publish all outputs. */
  processLowpass(x: number): number {
    const v3 = x - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    return v2;
  }
  reset(): void { this.ic1 = this.ic2 = 0; }
}

function polyBlep(t: number, dt: number): number {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
  return 0;
}

function saw(t: number, dt: number) { return 2 * t - 1 - polyBlep(t, dt); }

/** Band-limited oscillator: 0 saw, 1 square, 2 triangle, 3 sine. */
export class Osc {
  phase = 0;
  /** Advance the phase by one sample's fraction of a cycle, even at zero gain. */
  advance(cycles: number): void {
    this.phase += cycles;
    if (this.phase >= 1) this.phase -= 1;
  }
  /** Fast path for a saw, using a precomputed phase increment. */
  nextSaw(dt: number): number {
    const t = this.phase;
    this.advance(dt);
    return saw(t, dt);
  }
  next(freq: number, sr: number, shape: number): number {
    return this.nextStep(freq / sr, shape);
  }
  /** As next(), with a phase increment in cycles per sample. */
  nextStep(dt: number, shape: number): number {
    const t = this.phase;
    this.advance(dt);
    switch (shape) {
      case 0: return saw(t, dt);
      case 1: {
        let sq = t < 0.5 ? 1 : -1;
        sq += polyBlep(t, dt);
        // A normal oscillator advances by less than one cycle. Preserve the
        // remainder operation for out-of-range start phases and pitch bends.
        const half = t + 0.5;
        sq -= polyBlep(half >= 0 && half < 2 ? (half >= 1 ? half - 1 : half) : half % 1, dt);
        return sq;
      }
      // Naive triangle: only slope corners, so harmonics fall at 12 dB/oct and aliasing stays low.
      // (A one-pole "leaky integrator" of the square gave a ±0.76 shark fin, not a triangle.)
      case 2: return t < 0.5 ? 4 * t - 1 : 3 - 4 * t;
      default: return Math.sin(2 * Math.PI * t);
    }
  }
}

/** Fixed pool of voices with oldest-first stealing. */
export class VoiceAllocator<V extends { note: number; age: number; active(): boolean }> {
  readonly voices: V[];
  private clock = 0;
  constructor(voices: V[]) { this.voices = voices; }
  /** The voice to (re)use for a new note. */
  take(note: number): V {
    const same = this.voices.find((v) => v.note === note && v.active());
    const free = same ?? this.voices.find((v) => !v.active());
    const v = free ?? this.voices.reduce((a, b) => (a.age < b.age ? a : b));
    v.note = note;
    v.age = ++this.clock;
    return v;
  }
  find(note: number): V[] { return this.voices.filter((v) => v.note === note && v.active()); }
}

/** A delay line with fractional, linearly interpolated reads. */
export class DelayLine {
  private readonly buf: Float32Array;
  private w = 0;
  constructor(maxSamples: number) { this.buf = new Float32Array(Math.max(2, maxSamples)); }
  write(x: number): void {
    this.buf[this.w] = x;
    this.w = this.w + 1 === this.buf.length ? 0 : this.w + 1;
  }
  /** Read `d` samples ago (1 ≤ d < length). */
  read(d: number): number {
    const n = this.buf.length;
    const pos = this.w - clamp(d, 1, n - 2);
    const i = Math.floor(pos);
    const f = pos - i;
    // Clamping bounds i to one ring on either side of zero. NaN keeps the
    // original remainder semantics (and therefore the same NaN output).
    const first = i < 0 ? i + n : i;
    const second = first + 1 === n ? 0 : first + 1;
    const a = this.buf[first]!;
    const b = this.buf[second]!;
    return a + (b - a) * f;
  }
  clear(): void { this.buf.fill(0); }
}
