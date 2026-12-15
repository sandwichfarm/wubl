import { clamp, dbToGain, gainToDb, sincKernel, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/**
 * True-peak limiter (8× oversampled detection).
 *
 * Detection: a 4× polyphase windowed-sinc interpolator estimates the peak of every sample and of the seven points
 * between it and each neighbour (stereo-linked), so inter-sample overs count. The required gain (ceiling / peak) is
 * held at its minimum over the lookahead window, released with RELEASE, and then box-averaged over the same window,
 * so the gain is already down when the peak reaches the output and never moves faster than the lookahead. The audio
 * is delayed by the detector's delay plus the lookahead: that is `LATENCY`.
 *
 * The definition declares `latency: LATENCY`, so the host delays everything else to match. MIX blends the limited
 * signal with the dry signal delayed by the same LATENCY frames: MIX 0 is the input delayed by exactly LATENCY
 * frames, bit for bit.
 */

/**
 * Interpolator: UP phases × TAPS_PER_PHASE taps. 8× rather than 4× (a 4× reading can miss a near-Nyquist peak by up to
 * 0.7 dB) and a cutoff above base Nyquist: what that lets through (images) can only over-read, never under-read.
 */
const UP = 8;
const TAPS_PER_PHASE = 32;
const KERNEL = (() => {
  const k = sincKernel(UP * TAPS_PER_PHASE + 1, 0.08);
  let s = 0; for (const v of k) s += v;
  for (let i = 0; i < k.length; i++) k[i]! *= UP / s; // unity gain per phase
  return k;
})();
/** Detector delay in base-rate frames (centre of the kernel). */
const DET = TAPS_PER_PHASE / 2;
/** Lookahead, frames. */
export const LOOKAHEAD = 96;
/** Total delay of the limited signal, frames. */
export const LATENCY = DET + LOOKAHEAD;
/** Aim this far under the ceiling (dB) to cover the gain moving between samples. */
const MARGIN_DB = 0.05;

/** Linear ramp that lands exactly on its target. */
class Ramp {
  value: number; target: number;
  private inc = 0; private left = 0; private readonly n: number;
  constructor(v: number, ms: number, sr: number) { this.value = this.target = v; this.n = Math.max(1, Math.round((ms / 1000) * sr)); }
  get moving(): boolean { return this.left > 0; }
  set(t: number, snap = false): void {
    if (snap) { this.value = this.target = t; this.left = 0; return; }
    if (t === this.target && this.left === 0) return;
    this.target = t; this.left = this.n; this.inc = (t - this.value) / this.n;
  }
  next(): number { if (this.left > 0) this.value = --this.left === 0 ? this.target : this.value + this.inc; return this.value; }
}

export const params: readonly ParamSpec[] = [
  { id: 'input', name: 'INPUT', min: -12, max: 24, default: 0, step: 0.1, unit: 'dB' },
  { id: 'ceiling', name: 'CEILING', min: -12, max: 0, default: -1, step: 0.1, unit: 'dBTP' },
  { id: 'release', name: 'RELEASE', min: 5, max: 1000, default: 120, curve: 'exp', unit: 'ms' },
  { id: 'mix', name: 'MIX', min: 0, max: 100, default: 100, unit: '%' },
];

/** BS.1770 K-weighting stage (direct-form I), designed for any rate (gives the standard 48 kHz coefficients). */
class KStage {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  constructor(sr: number, shelf: boolean) {
    if (shelf) {
      const G = 3.99984385397, Q = 0.7071752369554193, K = Math.tan((Math.PI * 1681.9744509555319) / sr);
      const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416), a0 = 1 + K / Q + K * K;
      this.b0 = (Vh + (Vb * K) / Q + K * K) / a0; this.b1 = (2 * (K * K - Vh)) / a0; this.b2 = (Vh - (Vb * K) / Q + K * K) / a0;
      this.a1 = (2 * (K * K - 1)) / a0; this.a2 = (1 - K / Q + K * K) / a0;
    } else {
      const Q = 0.5003270373253953, K = Math.tan((Math.PI * 38.13547087613982) / sr), a0 = 1 + K / Q + K * K;
      this.b0 = 1; this.b1 = -2; this.b2 = 1; this.a1 = (2 * (K * K - 1)) / a0; this.a2 = (1 - K / Q + K * K) / a0;
    }
  }
  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y; return y;
  }
}

/** BS.1770 loudness on the output, with an integrated-loudness histogram (0.1 LU bins from −70 to +5 LUFS). */
const HIST_LO = -70, HIST_BINS = 750;

/** Live values for the surface (dB unless noted). */
export const meters = {
  inPeak: -120, outPeak: -120, gr: 0, grMax: 0, ceiling: -1,
  momentary: -120, shortTerm: -120, integrated: -120,
  /** Set by the surface to restart integrated loudness. */
  resetLoudness: false,
};

export const definition: DeviceDefinition = {
  name: 'fx-limit',
  role: 'effect',
  color: '#FF3D7F',
  params,
  pages: [
    { name: 'LIMIT', params: ['input', 'ceiling', 'release', 'mix'] },
  ],
  surface: { w: 480, h: 240 },
  latency: LATENCY,
  create({ sampleRate: sr }) {
    const T = TAPS_PER_PHASE;
    // Input history per channel, doubled so a window is always contiguous.
    const histL = new Float64Array(2 * T), histR = new Float64Array(2 * T);
    let hp = 0;
    // Per-sample peak (max |.| of the sample and the 3 interpolated points after it), ring for the "before" side.
    let prevSeg = 0;
    // Gain pipeline rings.
    const W = LOOKAHEAD + 1;
    const req = new Float64Array(W); // required gain, last W samples
    const rel = new Float64Array(W); // released held gain, last W samples (box window)
    let wp = 0; let boxSum = W; rel.fill(1); req.fill(1);
    let relState = 1;
    // Audio delay lines (LATENCY frames).
    const D = LATENCY + 1;
    const dl = new Float32Array(D), dr = new Float32Array(D), rawL = new Float32Array(D), rawR = new Float32Array(D);
    let dp = 0;
    const inputDb = new Ramp(0, 100, sr), ceil = new Ramp(dbToGain(-1 - MARGIN_DB), 20, sr), mix = new Ramp(1, 20, sr);
    let relCoef = 0;
    const setRelease = (ms: number): void => { relCoef = 1 - Math.exp(-1 / ((clamp(ms, 5, 1000) / 1000) * sr)); };
    setRelease(120);
    let gInCache = 1;
    let started = false;
    // Loudness.
    const k1 = [new KStage(sr, true), new KStage(sr, true)];
    const k2 = [new KStage(sr, false), new KStage(sr, false)];
    const step = Math.round(sr / 10); // 100 ms
    const blocks = new Float64Array(30); let bi = 0; let filled = 0; let acc = 0; let accN = 0;
    const histCount = new Float64Array(HIST_BINS), histPow = new Float64Array(HIST_BINS);
    let inPk = 0, outPk = 0, grPk = 1;
    const lufs = (ms: number): number => (ms > 0 ? -0.691 + 10 * Math.log10(ms) : -120);
    const integrated = (): number => {
      let n = 0, p = 0;
      for (let b = 0; b < HIST_BINS; b++) { n += histCount[b]!; p += histPow[b]!; }
      if (n === 0) return -120;
      const rel = lufs(p / n) - 10; let n2 = 0, p2 = 0;
      for (let b = 0; b < HIST_BINS; b++) if (HIST_LO + (b + 0.5) / 10 >= rel) { n2 += histCount[b]!; p2 += histPow[b]!; }
      return n2 ? lufs(p2 / n2) : -120;
    };
    const resetLoudness = (): void => { histCount.fill(0); histPow.fill(0); meters.integrated = -120; };
    return {
      param(id, v) {
        const snap = !started;
        switch (id) {
          case 'input': inputDb.set(clamp(v, -12, 24), snap); gInCache = dbToGain(inputDb.value); break;
          case 'ceiling': ceil.set(dbToGain(clamp(v, -12, 0) - MARGIN_DB), snap); meters.ceiling = clamp(v, -12, 0); break;
          case 'release': setRelease(v); break;
          case 'mix': {
            mix.set(clamp(v, 0, 100) / 100, snap);
            break;
          }
        }
      },
      panic() {
        histL.fill(0); histR.fill(0); req.fill(1); rel.fill(1); boxSum = W; relState = 1; dl.fill(0); dr.fill(0); rawL.fill(0); rawR.fill(0);
      },
      render(out, off, frames, ctx) {
        started = true;
        if (meters.resetLoudness) { meters.resetLoudness = false; resetLoudness(); }
        const inp = ctx.input;
        for (let i = 0; i < frames; i++) {
          const j = (off + i) * 2;
          const xl = inp ? inp[j]! : 0, xr = inp ? inp[j + 1]! : 0;
          // INPUT ramps in dB (a linear-gain ramp would do most of a big boost in its first few ms).
          if (inputDb.moving) gInCache = dbToGain(inputDb.next());
          const gIn = gInCache, c = ceil.next();
          const m = mix.next();
          const al = xl * gIn, ar = xr * gIn;
          const al2 = Math.abs(al), ar2 = Math.abs(ar);
          if (al2 > inPk) inPk = al2; if (ar2 > inPk) inPk = ar2;
          // Detector: write history, interpolate 3 points between the samples DET and DET−1 frames ago.
          histL[hp] = histL[hp + T] = al; histR[hp] = histR[hp + T] = ar;
          hp = (hp + 1) % T;
          // Window: oldest..newest at hp..hp+T−1. Interpolated point at phase p (1..3) after sample s = hp+T/2−1.
          let pk = 0;
          for (let p = 1; p < UP; p++) {
            let sl = 0, sr2 = 0;
            for (let t = 0; t < T; t++) { const k = KERNEL[UP * (T - 1 - t) + p]!; sl += k * histL[hp + t]!; sr2 += k * histR[hp + t]!; }
            const v = Math.max(Math.abs(sl), Math.abs(sr2)); if (v > pk) pk = v;
          }
          const s0 = hp + T / 2 - 1;
          const smp = Math.max(Math.abs(histL[s0]!), Math.abs(histR[s0]!));
          // Peak "at" this sample: itself and the inter-sample peaks on both sides.
          const peak = Math.max(smp, pk, prevSeg);
          prevSeg = pk;
          const need = peak > c ? c / peak : 1;
          // Hold the minimum over the window, release upward, box-average.
          req[wp] = need;
          let h = 1; for (let k = 0; k < W; k++) if (req[k]! < h) h = req[k]!;
          relState = h < relState ? h : relState + (h - relState) * relCoef;
          boxSum += relState - rel[wp]!; rel[wp] = relState;
          wp = (wp + 1) % W;
          if (wp === 0) { boxSum = 0; for (let k = 0; k < W; k++) boxSum += rel[k]!; }
          const g = boxSum / W;
          // Delayed audio.
          dl[dp] = al; dr[dp] = ar; rawL[dp] = xl; rawR[dp] = xr;
          const rp = (dp + D - LATENCY) % D; dp = (dp + 1) % D;
          let yl = dl[rp]! * g, yr = dr[rp]! * g;
          // Sample-peak safety (never expected to engage).
          if (yl > c) yl = c; else if (yl < -c) yl = -c;
          if (yr > c) yr = c; else if (yr < -c) yr = -c;
          if (g < grPk) grPk = g;
          // Loudness of the limited signal.
          const kl = k2[0]!.process(k1[0]!.process(yl)), kr = k2[1]!.process(k1[1]!.process(yr));
          acc += kl * kl + kr * kr;
          if (++accN === step) {
            blocks[bi] = acc / step; bi = (bi + 1) % 30; if (filled < 30) filled++; acc = 0; accN = 0;
            let m4 = 0; for (let k = 1; k <= 4; k++) m4 += blocks[(bi - k + 30) % 30]!;
            const mom = filled >= 4 ? m4 / 4 : 0;
            let s30 = 0; for (let k = 0; k < 30; k++) s30 += blocks[k]!;
            meters.momentary = lufs(mom); meters.shortTerm = filled >= 30 ? lufs(s30 / 30) : -120;
            if (mom > 0) { const L = lufs(mom); if (L >= HIST_LO) { const b = Math.min(HIST_BINS - 1, Math.floor((L - HIST_LO) * 10)); histCount[b]!++; histPow[b]! += mom; } }
          }
          // Output.
          let ol: number, or: number;
          const dxl = rawL[rp]!, dxr = rawR[rp]!; // dry, delayed by LATENCY like the limited signal
          if (m === 0) { ol = dxl; or = dxr; } else if (m === 1) { ol = yl; or = yr; } else { ol = dxl + m * (yl - dxl); or = dxr + m * (yr - dxr); }
          const ao = Math.max(Math.abs(ol), Math.abs(or)); if (ao > outPk) outPk = ao;
          out[j] = ol; out[j + 1] = or;
        }
        meters.inPeak = Math.max(gainToDb(inPk), meters.inPeak - 1.5); meters.outPeak = Math.max(gainToDb(outPk), meters.outPeak - 1.5);
        meters.gr = gainToDb(grPk); meters.grMax = Math.min(meters.grMax, meters.gr);
        inPk = outPk = 0; grPk = 1;
        meters.integrated = integrated();
      },
    };
  },
};
