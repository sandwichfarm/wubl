import { Biquad, clamp, dbToGain, Oversampler, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/**
 * fx-saturate: analogue-style saturation in three flavours, oversampled.
 *
 * TYPE picks the curve, all built on an erf sigmoid (no poles, so harmonics
 * die off fast and 4× oversampling keeps them from folding back): TAPE (a
 * firm symmetric knee, odd harmonics), CONSOLE (a longer, gentler knee that
 * keeps more transient), TUBE (biased off centre, so the halves clip unevenly
 * and even harmonics come in; a DC blocker follows). Switching TYPE
 * crossfades the curves over 30 ms.
 *
 * DRIVE (dB) pushes the signal into the curve; the output is compensated so a
 * −6 dBFS peak comes out at about the same level at any DRIVE, so turning DRIVE
 * up changes colour more than loudness. TONE tilts the result (a high shelf at
 * 2.5 kHz, ±9 dB at ±100 %). OUT is a final trim.
 *
 * The curve runs at 4× through the SDK's `Oversampler`, whose linear-phase
 * FIRs delay the wet path by `GROUP_DELAY` samples (fractional; `LATENCY` is it
 * rounded, for the host). The dry path is delayed to match exactly (integer
 * delay plus a Thiran all-pass) so a partial MIX doesn't comb. DRIVE tops out
 * at `DRIVE_MAX` because a harder curve aliases audibly even at 4×. The definition declares
 * `latency: LATENCY`, so the host lines it up with other tracks. MIX = 0 passes
 * the input through unchanged, delayed by exactly LATENCY frames (the dry
 * crosses to the fractional alignment over the first 5 % of MIX).
 */

export const FACTOR = 4;
export const TAPS = 23;
/**
 * The oversampler's true group delay at the base rate, measured once from its impulse response (its FIRs are
 * linear-phase, so this is exact). It is fractional; `Oversampler.latency` rounds the filter length down instead.
 */
export const GROUP_DELAY: number = (() => {
  const os = new Oversampler(FACTOR, TAPS); let s = 0; let m = 0;
  for (let n = 0; n < 4 * TAPS; n++) { const y = os.process(n === 0 ? 1 : 0, (v) => v); s += y; m += n * y; }
  return m / s;
})();
/** Samples of delay the wet path adds (and the dry path is given to match), at the base rate: the group delay, rounded. */
export const LATENCY: number = Math.round(GROUP_DELAY);

/** DRIVE's top, dB: the most that stays clean of aliasing (folded harmonics below −60 dB on a −1 dBFS 11 kHz tone). */
export const DRIVE_MAX = 12;

export const TYPES = ['TAPE', 'CONSOLE', 'TUBE'] as const;

export const params: readonly ParamSpec[] = [
  { id: 'type', name: 'TYPE', min: 0, max: 2, default: 0, step: 1, options: TYPES },
  { id: 'drive', name: 'DRIVE', min: 0, max: DRIVE_MAX, default: 6, unit: 'dB', step: 0.1 },
  { id: 'tone', name: 'TONE', min: -100, max: 100, default: 0, unit: '%' },
  { id: 'out', name: 'OUT', min: -24, max: 12, default: 0, unit: 'dB', step: 0.1 },
  { id: 'mix', name: 'MIX', min: 0, max: 100, default: 100, unit: '%' },
];

/** The three curves, each ~unity slope at 0 and bounded. */
/**
 * erf(x·√π/2): a sigmoid with slope 1 at 0 that, unlike tanh, has no poles, so its harmonics fall off like a
 * Gaussian instead of exponentially and stay below the oversampler's fold-back even driven hard.
 * Abramowitz–Stegun 7.1.26 (error < 2e-7), smooth for x ≠ 0 and odd.
 */
export function sig(x: number): number {
  if (x === 0) return 0;
  const z = (x < 0 ? -x : x) * 0.886226925452758;
  const t = 1 / (1 + 0.3275911 * z);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x < 0 ? -y : y;
}
/** TAPE: the plain sigmoid, a firm symmetric knee (odd harmonics). */
export const tape = (x: number): number => sig(x);
/** CONSOLE: a longer, gentler knee (a soft sigmoid under a firm one), so transients keep more of their edge. */
export const consoleCurve = (x: number): number => 0.6 * sig(x) + sig(0.4 * x);
const TUBE_BIAS = 0.4; const TUBE_T = sig(TUBE_BIAS); const TUBE_N = Math.exp((Math.PI * TUBE_BIAS * TUBE_BIAS) / 4);
/** TUBE: the sigmoid biased off centre, so the halves clip unevenly (even harmonics too). */
export const tube = (x: number): number => (sig(x + TUBE_BIAS) - TUBE_T) * TUBE_N;
const CURVES = [tape, consoleCurve, tube];

/** Output compensation at a drive gain: a −6 dBFS peak in gives about −6 dBFS out. Blended across curves by weight. */
const compensation = (g: number, w: readonly number[]): number => {
  let y = 0;
  for (let t = 0; t < 3; t++) y += w[t]! * Math.abs(CURVES[t]!(0.5 * g));
  return y > 1e-9 ? 0.5 / y : 1;
};

/** Linear ramp to a target over a fixed time, exact on arrival. */
class Ramp {
  value: number; target: number;
  private inc = 0; private left = 0; private readonly n: number;
  constructor(v: number, ms: number, sr: number) { this.value = this.target = v; this.n = Math.max(1, Math.round((ms / 1000) * sr)); }
  set(t: number, snap: boolean): void {
    this.target = t;
    if (snap) { this.value = t; this.left = 0; return; }
    this.left = this.n; this.inc = (t - this.value) / this.n;
  }
  next(): number {
    if (this.left > 0) this.value = --this.left === 0 ? this.target : this.value + this.inc;
    return this.value;
  }
}

/** Safety ceiling on the processed output: linear up to ±2, then a soft shoulder that never reaches the studio's ±4 limit. */
const guard = (x: number): number => {
  const a = x < 0 ? -x : x;
  if (a <= 2) return x;
  const y = 2 + 2 * Math.tanh((a - 2) / 2);
  return x < 0 ? -y : y;
};

export const definition: DeviceDefinition = {
  name: 'fx-saturate',
  role: 'effect',
  offlineSpans: true,
  color: '#FFC21A',
  latency: LATENCY,
  params,
  pages: [
    { name: 'SATURATE', params: ['type', 'drive', 'tone', 'mix'] },
    { name: 'OUT', params: ['out'] },
  ],
  create({ sampleRate: sr }) {
    const osL = new Oversampler(FACTOR, TAPS); const osR = new Oversampler(FACTOR, TAPS);
    // Dry alignment: an integer delay plus a first-order Thiran all-pass for the fraction (flat magnitude).
    // The plain dry is delayed by exactly LATENCY (bit-exact at MIX 0, which is what the host compensates for);
    // the blended dry takes the tap one sample earlier through the Thiran, to land on GROUP_DELAY.
    const DI = LATENCY - 1; const DF = GROUP_DELAY - DI; // DF in [0.5, 1.5]
    const thiran = (1 - DF) / (1 + DF);
    let tzl = 0, tyl = 0, tzr = 0, tyr = 0;
    const D = LATENCY + 1;
    const dly = new Float32Array(D * 2); let dw = 0;
    const toneL = new Biquad(sr, 'highshelf', 2500, Math.SQRT1_2, 0); const toneR = new Biquad(sr, 'highshelf', 2500, Math.SQRT1_2, 0);
    const drive = new Ramp(dbToGain(6), 30, sr); const out = new Ramp(1, 20, sr); const mix = new Ramp(1, 20, sr);
    const tone = new Ramp(0, 30, sr);
    const w = [new Ramp(1, 30, sr), new Ramp(0, 30, sr), new Ramp(0, 30, sr)];
    const wNow = [1, 0, 0];
    // DC blocker after the curve (the TUBE curve is asymmetric).
    let dcxL = 0, dcyL = 0, dcxR = 0, dcyR = 0;
    const R = Math.exp((-2 * Math.PI * 8) / sr);
    let started = false; let toneShown = 0; let tick = 0;
    // The curve for the oversampler: one closure, reading the crossfade weights.
    const shape = (x: number): number => {
      let y = 0;
      if (wNow[0]! > 0) y += wNow[0]! * tape(x);
      if (wNow[1]! > 0) y += wNow[1]! * consoleCurve(x);
      if (wNow[2]! > 0) y += wNow[2]! * tube(x);
      return y;
    };
    let comp = compensation(dbToGain(6), wNow);

    return {
      param(id, x) {
        switch (id) {
          case 'type': { const t = Math.round(clamp(x, 0, 2)); for (let k = 0; k < 3; k++) w[k]!.set(k === t ? 1 : 0, !started); break; }
          case 'drive': drive.set(dbToGain(clamp(x, 0, DRIVE_MAX)), !started); break;
          case 'tone': tone.set(clamp(x, -100, 100) / 100, !started); break;
          case 'out': out.set(dbToGain(clamp(x, -24, 12)), !started); break;
          case 'mix': mix.set(clamp(x, 0, 100) / 100, !started); break;
        }
      },
      panic() { osL.reset(); osR.reset(); dly.fill(0); tzl = tyl = tzr = tyr = 0; toneL.reset(); toneR.reset(); dcxL = dcyL = dcxR = dcyR = 0; },
      render(o, off, frames, ctx) {
        if (!started) {
          started = true;
          for (let k = 0; k < 3; k++) wNow[k] = w[k]!.value;
          comp = compensation(drive.value, wNow);
          toneShown = tone.value; const gdb = toneShown * 9; toneL.set('highshelf', 2500, Math.SQRT1_2, gdb); toneR.set('highshelf', 2500, Math.SQRT1_2, gdb);
        }
        const inp = ctx.input;
        for (let i = 0; i < frames; i++) {
          const j = (off + i) * 2;
          const xl = inp ? inp[j]! : 0; const xr = inp ? inp[j + 1]! : 0;
          const g = drive.next(); const og = out.next(); const mx = mix.next(); const tn = tone.next();
          wNow[0] = w[0]!.next(); wNow[1] = w[1]!.next(); wNow[2] = w[2]!.next();
          // Coefficients and compensation at control rate (every 16 samples) while anything moves.
          if (++tick >= 16) {
            tick = 0;
            comp = compensation(g, wNow);
            if (tn !== toneShown) { toneShown = tn; const gdb = tn * 9; toneL.set('highshelf', 2500, Math.SQRT1_2, gdb); toneR.set('highshelf', 2500, Math.SQRT1_2, gdb); }
          }
          const sl = osL.process(xl * g, shape); const sr2 = osR.process(xr * g, shape);
          let yl = sl - dcxL + R * dcyL; dcxL = sl; dcyL = yl;
          let yr = sr2 - dcxR + R * dcyR; dcxR = sr2; dcyR = yr;
          yl = toneL.process(yl) * comp * og; yr = toneR.process(yr) * comp * og;
          // Dry: `ql/qr` delayed by exactly LATENCY; `il/ir` one sample less, for the fractional Thiran.
          dly[dw * 2] = xl; dly[dw * 2 + 1] = xr;
          const r = (dw + 1) % D; const ql = dly[r * 2]!; const qr = dly[r * 2 + 1]!;
          const r2 = (dw + 2) % D; const il = dly[r2 * 2]!; const ir = dly[r2 * 2 + 1]!;
          dw = r;
          const al = thiran * il + tzl - thiran * tyl; tzl = il; tyl = al;
          const ar = thiran * ir + tzr - thiran * tyr; tzr = ir; tyr = ar;
          if (mx === 0 && mix.target === 0) { o[j] = ql; o[j + 1] = qr; continue; }
          const k = mx >= 0.05 ? 1 : mx / 0.05;
          const dl = ql + k * (al - ql); const dr = qr + k * (ar - qr);
          o[j] = guard(dl + mx * (yl - dl)); o[j + 1] = guard(dr + mx * (yr - dr));
        }
      },
    };
  },
};
