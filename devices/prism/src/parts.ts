import { Noise, softclip } from '@wubl/device';

/** The voice's building blocks: envelopes, LFOs, the multi-type filter, sub and noise. */

const TAU = 2 * Math.PI;

/** Stage curve: t (0..1) → 0..1, bent by k (0 = straight; negative = fast start, like an exponential decay). */
export function bend(t: number, k: number, den: number): number {
  return k > -0.01 && k < 0.01 ? t : (Math.exp(k * t) - 1) / den;
}
export const curveK = (c: number): number => (c / 100) * 8;

/** ENV: attack, hold, decay, sustain, release, each of A/D/R with its own curve. Times in seconds. */
export class Env {
  a = 0.001; h = 0; d = 1; s = 1; r = 0.015;
  ka = 0; kd = -4.8; kr = -4.8;
  private da = 0; private dd = 0; private dr = 0;
  /** 0 idle, 1 attack, 2 hold, 3 decay, 4 sustain, 5 release */
  stage = 0;
  value = 0;
  private t = 0; private from = 0;
  constructor(private readonly sr: number) { this.setCurves(0, -60, -60); }
  setCurves(ac: number, dc: number, rc: number): void {
    this.ka = curveK(ac); this.kd = curveK(dc); this.kr = curveK(rc);
    this.da = Math.exp(this.ka) - 1; this.dd = Math.exp(this.kd) - 1; this.dr = Math.exp(this.kr) - 1;
  }
  /** Gate on restarts the attack from where the envelope is (no click); off goes to release. */
  gate(on: boolean): void {
    if (on) { this.from = this.value; this.stage = 1; this.t = 0; }
    else if (this.stage !== 0 && this.stage !== 5) { this.from = this.value; this.stage = 5; this.t = 0; }
  }
  kill(): void { this.stage = 0; this.value = 0; this.t = 0; }
  get active(): boolean { return this.stage !== 0; }
  /** Advance `n` samples; returns the new value. */
  next(n: number): number {
    const sr = this.sr;
    switch (this.stage) {
      case 1:
        this.t += n / Math.max(1, this.a * sr);
        if (this.t >= 1) { this.value = 1; this.stage = this.h > 0.0002 ? 2 : 3; this.t = 0; }
        else this.value = this.from + (1 - this.from) * bend(this.t, this.ka, this.da);
        break;
      case 2:
        this.value = 1; this.t += n / Math.max(1, this.h * sr);
        if (this.t >= 1) { this.stage = 3; this.t = 0; }
        break;
      case 3:
        this.t += n / Math.max(1, this.d * sr);
        if (this.t >= 1) { this.value = this.s; this.stage = 4; this.t = 0; }
        else this.value = 1 - (1 - this.s) * bend(this.t, this.kd, this.dd);
        break;
      case 4: this.value = this.s; break;
      case 5:
        this.t += n / Math.max(1, this.r * sr);
        if (this.t >= 1) { this.value = 0; this.stage = 0; this.t = 0; }
        else this.value = this.from * (1 - bend(this.t, this.kr, this.dr));
        break;
    }
    return this.value;
  }
}

/** One LFO instance (each voice has its own four). Output 0..1. */
export class Lfo {
  phase = 0;
  done = false;
  out = 0;
  private sm = 0;
  private r0 = 0; private r1 = 0;
  private age = 0;
  constructor(private readonly noise: Noise) {}
  start(phase: number): void { this.phase = phase - Math.floor(phase); this.done = false; this.age = 0; this.r0 = this.noise.next() * 0.5 + 0.5; this.r1 = this.noise.next() * 0.5 + 0.5; this.sm = -1; }
  /**
   * Advance `n` samples at `hz`. `mode` 0 TRIG, 1 ENV (one cycle, then holds), 2 OFF (free).
   * `nodes` are DRAW's 8 values (0..1). `rise`/`delay` in s; `smooth` 0..1.
   */
  next(n: number, sr: number, hz: number, shape: number, mode: number, nodes: Float64Array, rise: number, delay: number, smooth: number): number {
    const dt = n / sr;
    this.age += dt;
    if (!this.done) {
      this.phase += hz * dt;
      if (this.phase >= 1) {
        if (mode === 1) { this.phase = 1; this.done = true; }
        else { this.phase -= Math.floor(this.phase); this.r0 = this.r1; this.r1 = this.noise.next() * 0.5 + 0.5; }
      }
    }
    const p = this.phase >= 1 ? 0.999999 : this.phase;
    let v: number;
    switch (shape) {
      case 0: v = 0.5 - 0.5 * Math.cos(TAU * p); break;
      case 1: v = p < 0.5 ? 2 * p : 2 - 2 * p; break;
      case 2: v = p; break;
      case 3: v = 1 - p; break;
      case 4: v = p < 0.5 ? 1 : 0; break;
      case 5: v = this.r0; break;
      case 6: v = this.r0 + (this.r1 - this.r0) * (0.5 - 0.5 * Math.cos(Math.PI * p)); break;
      default: { const x = p * 8; const i = Math.floor(x); const f = x - i; v = nodes[i]! + (nodes[(i + 1) & 7]! - nodes[i]!) * f; }
    }
    // Rise and delay: silent for `delay`, then fades in over `rise`.
    const g = this.age < delay ? 0 : rise > 0.0002 ? Math.min(1, (this.age - delay) / rise) : 1;
    v *= g;
    if (this.sm < 0) this.sm = v;
    if (smooth > 0.001) { const tc = smooth * smooth * 0.5 / Math.max(0.05, hz); this.sm += (v - this.sm) * (1 - Math.exp(-dt / tc)); } else this.sm = v;
    this.out = this.sm;
    return this.sm;
  }
}

/** Formant centres (Hz) for VAR's vowel sweep: A E I O U. */
const VOWELS = [[800, 1150, 2900], [400, 2100, 2800], [300, 2300, 3000], [450, 800, 2830], [325, 700, 2530]];

/**
 * The filter: 18 types, stereo, one per voice (and one in the FX rack). Coefficients
 * are set at control rate with `set`; `process` runs one sample of each channel.
 */
export class Filter {
  type = 1;
  private g = 0; private k = 1; private a1 = 0; private a2 = 0; private a3 = 0;
  private drive = 1; private fat = 0; private varAmt = 0; private res = 0;
  private fc = 1000;
  // SVF states [stage][ch]: ic1, ic2.
  private readonly s = new Float64Array(16);
  // Ladder: 4 poles × 2 channels.
  private readonly lad = new Float64Array(8);
  private lg = 0; private lfb = 0;
  // Comb, flange: a delay line per channel.
  private readonly dl: Float32Array; private readonly dr: Float32Array; private w = 0; private dlen = 1; private fbk = 0;
  // Phaser: 4 first-order allpasses × 2 channels, plus feedback.
  private readonly ap = new Float64Array(8); private apc = 0; private readonly apfb = new Float64Array(2);
  // Formant: three SVF bandpasses × 2 channels.
  private readonly fm = new Float64Array(12); private readonly fg = new Float64Array(3); private readonly fa = new Float64Array(3); private fk = 1;
  // Ring mod and S&H.
  private rph = 0; private rinc = 0; private sh = 0; private readonly shv = new Float64Array(2);
  out0 = 0; out1 = 0;
  constructor(private readonly sr: number) {
    this.dl = new Float32Array(Math.ceil(sr / 20) + 4); this.dr = new Float32Array(this.dl.length);
  }
  reset(): void { this.s.fill(0); this.lad.fill(0); this.dl.fill(0); this.dr.fill(0); this.ap.fill(0); this.apfb.fill(0); this.fm.fill(0); this.shv.fill(0); this.rph = 0; this.sh = 0; }
  /** cutoff Hz, res/drive/var 0..1. */
  set(type: number, cutoff: number, res: number, drive: number, vr: number): void {
    const sr = this.sr;
    const fc = Math.min(sr * 0.45, Math.max(16, cutoff));
    this.type = type; this.fc = fc; this.res = res; this.varAmt = vr;
    this.drive = 1 + drive * drive * 24;
    this.g = Math.tan((Math.PI * fc) / sr);
    this.k = 2 - 2 * Math.min(0.985, res);
    this.a1 = 1 / (1 + this.g * (this.g + this.k)); this.a2 = this.g * this.a1; this.a3 = this.g * this.a2;
    this.fat = vr;
    switch (type) {
      case 8: case 9: case 10: { // ladder / acid / dirty
        this.lg = 1 - Math.exp((-TAU * fc) / sr);
        this.lfb = res * (type === 9 ? 3.6 : 4.1);
        break;
      }
      case 11: case 12: case 13: {
        this.dlen = Math.min(this.dl.length - 2, Math.max(1, sr / fc));
        this.fbk = Math.min(0.97, res) * (type === 12 ? -1 : 1);
        break;
      }
      case 14: { const t = Math.tan((Math.PI * Math.min(fc, sr * 0.24)) / sr); this.apc = (t - 1) / (t + 1); break; }
      case 15: {
        const x = vr * 4; const i = Math.min(3, Math.floor(x)); const f = x - i;
        const shift = fc / 1000;
        this.fk = 2 - 2 * (0.6 + 0.38 * res);
        for (let j = 0; j < 3; j++) {
          const c = (VOWELS[i]![j]! + (VOWELS[i + 1]![j]! - VOWELS[i]![j]!) * f) * shift;
          this.fg[j] = Math.tan((Math.PI * Math.min(sr * 0.45, Math.max(30, c))) / sr);
          this.fa[j] = 1 / (j + 1);
        }
        break;
      }
      case 16: this.rinc = fc / sr; break;
      case 17: this.rinc = fc / sr; break;
    }
  }
  private svf(stage: number, ch: number, x: number): number {
    const o = stage * 4 + ch * 2;
    const ic1 = this.s[o]!; const ic2 = this.s[o + 1]!;
    const v3 = x - ic2; const v1 = this.a1 * ic1 + this.a2 * v3; const v2 = ic2 + this.a2 * ic1 + this.a3 * v3;
    this.s[o] = 2 * v1 - ic1; this.s[o + 1] = 2 * v2 - ic2;
    // Return by type: lp, bp, hp packed through `mode`.
    this.lastBp = v1; this.lastHp = x - this.k * v1 - v2;
    return v2;
  }
  private lastBp = 0; private lastHp = 0;
  private one(ch: number, x: number): number {
    if (this.drive > 1.001) x = softclip(x * this.drive) / Math.sqrt(this.drive);
    switch (this.type) {
      case 0: { const y = this.svf(0, ch, x); return this.fatten(y); }
      case 1: { const y = this.svf(1, ch, this.svf(0, ch, x)); return this.fatten(y); }
      case 2: { this.svf(0, ch, x); return this.fatten(this.lastHp); }
      case 3: { this.svf(0, ch, x); const h = this.lastHp; this.svf(1, ch, h); return this.fatten(this.lastHp); }
      case 4: { this.svf(0, ch, x); return this.fatten(this.lastBp * this.k); }
      case 5: { this.svf(0, ch, x); const b = this.lastBp * this.k; this.svf(1, ch, b); return this.fatten(this.lastBp * this.k); }
      case 6: { const lp = this.svf(0, ch, x); return lp + this.lastHp; }
      case 7: { this.svf(0, ch, x); return x + this.lastBp * this.k * this.res * 4; }
      case 8: case 9: case 10: {
        const o = ch * 4; const L = this.lad;
        const poles = this.type === 9 ? 3 : 4;
        const fbIn = L[o + poles - 1]!;
        let u = x - this.lfb * (this.type === 10 ? softclip(fbIn * (1 + this.varAmt * 2)) : fbIn);
        u = softclip(u);
        for (let p = 0; p < poles; p++) { L[o + p] = L[o + p]! + this.lg * (u - L[o + p]!); u = L[o + p]!; }
        // VAR on the ladders restores the bass that resonance takes away.
        return u * (1 + this.res * this.varAmt * 2);
      }
      case 11: case 12: case 13: {
        const buf = ch === 0 ? this.dl : this.dr; const n = buf.length;
        let pos = this.w - this.dlen; if (pos < 0) pos += n;
        const i = pos | 0; const f = pos - i;
        const d = buf[i]! + (buf[(i + 1) % n]! - buf[i]!) * f;
        // VAR damps the comb's feedback.
        const fb = d * (1 - this.varAmt * 0.7);
        buf[this.w] = x + this.fbk * fb;
        return this.type === 13 ? 0.5 * (x + d) : (x + d) * 0.5;
      }
      case 14: {
        const o = ch * 4; let u = x + this.apfb[ch]! * this.res * 0.9;
        for (let p = 0; p < 4; p++) { const z = this.ap[o + p]!; const y = this.apc * u + z; this.ap[o + p] = u - this.apc * y; u = y; }
        this.apfb[ch] = u;
        return 0.5 * (x + u);
      }
      case 15: {
        let y = 0;
        for (let j = 0; j < 3; j++) {
          const o = ch * 6 + j * 2; const g = this.fg[j]!; const k = this.fk;
          const a1 = 1 / (1 + g * (g + k)); const a2 = g * a1; const a3 = g * a2;
          const ic1 = this.fm[o]!; const ic2 = this.fm[o + 1]!;
          const v3 = x - ic2; const v1 = a1 * ic1 + a2 * v3; const v2 = ic2 + a2 * ic1 + a3 * v3;
          this.fm[o] = 2 * v1 - ic1; this.fm[o + 1] = 2 * v2 - ic2;
          y += v1 * k * this.fa[j]!;
        }
        return y * 1.6;
      }
      case 16: return x * Math.sin(TAU * this.rph) * (0.5 + 0.5 * (1 - this.varAmt)) + x * 0.5 * this.varAmt;
      default: { if (this.sh < this.rinc) this.shv[ch] = x; return this.shv[ch]!; }
    }
  }
  private fatten(y: number): number { return this.fat > 0.001 ? softclip(y * (1 + this.fat * 3)) * (1 + this.fat * 0.3) : y; }
  /** One stereo sample in; `out0`/`out1` out. */
  process(l: number, r: number): void {
    this.out0 = this.one(0, l);
    this.out1 = this.one(1, r);
    const t = this.type;
    if (t >= 11 && t <= 13) this.w = (this.w + 1) % this.dl.length;
    if (t === 16) { this.rph += this.rinc; if (this.rph >= 1) this.rph -= 1; }
    if (t === 17) { this.sh += this.rinc; if (this.sh >= 1) this.sh -= 1; }
  }
}

/** Sub oscillator: 0 sine, 1 rounded square, 2 triangle, 3 saw, 4 square, 5 25% pulse. Band-limited by polyBLEP. */
export function subWave(shape: number, p: number, dt: number): number {
  switch (shape) {
    case 0: return Math.sin(TAU * p);
    case 1: return Math.tanh(4 * Math.sin(TAU * p)) * 1.0007;
    case 2: return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
    case 3: return 1 - 2 * p + blep(p, dt);
    case 4: return (p < 0.5 ? 1 : -1) + blep(p, dt) - blep((p + 0.5) % 1, dt);
    default: return (p < 0.25 ? 1 : -1) * 0.9 + (blep(p, dt) - blep((p + 0.75) % 1, dt)) * 0.9;
  }
}
function blep(t: number, dt: number): number {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
  return 0;
}

/** Noise: six colours, played back at a speed (PITCH), so it can be keyed like Serum's noise samples. */
export class NoiseGen {
  private b0 = 0; private b1 = 0; private b2 = 0; private brown = 0; private prevW = 0; private crack = 0;
  private pos = 0; private a = 0; private b = 0;
  constructor(private readonly n: Noise) {}
  reset(): void { this.b0 = this.b1 = this.b2 = this.brown = this.prevW = this.crack = 0; this.pos = 0; this.a = this.b = 0; }
  private gen(color: number): number {
    const w = this.n.next();
    switch (color) {
      case 0: return w;
      case 1: { this.b0 = 0.99765 * this.b0 + w * 0.099046; this.b1 = 0.963 * this.b1 + w * 0.2965164; this.b2 = 0.57 * this.b2 + w * 1.0526913; return (this.b0 + this.b1 + this.b2 + w * 0.1848) * 0.25; }
      case 2: { this.brown = (this.brown + w * 0.04) * 0.996; return this.brown * 2.5; }
      case 3: { const y = (w - this.prevW) * 0.5; this.prevW = w; return y; }
      case 4: return w > 0 ? 0.8 : -0.8;
      default: { if (w > 0.997) this.crack = (this.n.next() > 0 ? 1 : -1); else this.crack *= 0.6; return this.crack; }
    }
  }
  /** One sample at playback `speed` (1 = every sample new). */
  next(color: number, speed: number): number {
    this.pos += speed;
    let guard = 0;
    while (this.pos >= 1 && guard++ < 8) { this.pos -= 1; this.a = this.b; this.b = this.gen(color); }
    if (this.pos >= 1) this.pos -= Math.floor(this.pos);
    return this.a + (this.b - this.a) * this.pos;
  }
}
