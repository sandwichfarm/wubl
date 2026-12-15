import { Crossover, clamp, dbToGain, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/**
 * M/S stereo imager. M = (L+R)/2, S = (L−R)/2; S is scaled by WIDTH and the result decoded back.
 * MONO BELOW runs the side channel through a Linkwitz–Riley crossover and keeps only its high band, so the lows
 * go mono. Exact cases: WIDTH 0 writes M to both sides (L === R), and WIDTH 100 with MONO BELOW off, BAL 0 and
 * OUT 0 dB passes the input through bit for bit; MIX 0 is the dry input bit for bit.
 */

/** Linear ramp that lands exactly on its target (so the exact cases above are reached, not approached). */
export class Ramp {
  value: number; target: number;
  private inc = 0; private left = 0; private readonly n: number;
  constructor(v: number, ms: number, sr: number) { this.value = this.target = v; this.n = Math.max(1, Math.round((ms / 1000) * sr)); }
  get moving(): boolean { return this.left > 0; }
  set(t: number, snap = false): void {
    if (snap) { this.value = this.target = t; this.left = 0; return; }
    if (t === this.target && this.left === 0) return;
    this.target = t; this.left = this.n; this.inc = (t - this.value) / this.n;
  }
  next(): number {
    if (this.left > 0) this.value = --this.left === 0 ? this.target : this.value + this.inc;
    return this.value;
  }
}

export const params: readonly ParamSpec[] = [
  { id: 'width', name: 'WIDTH', min: 0, max: 200, default: 100, unit: '%' },
  { id: 'mono', name: 'MONO BELOW', min: 0, max: 500, default: 0, unit: 'Hz' },
  { id: 'bal', name: 'BAL', min: -100, max: 100, default: 0 },
  { id: 'out', name: 'OUT', min: -24, max: 12, default: 0, step: 0.1, unit: 'dB' },
  { id: 'mix', name: 'MIX', min: 0, max: 100, default: 100, unit: '%' },
];

export const definition: DeviceDefinition = {
  name: 'fx-imager',
  role: 'effect',
  color: '#3D7BFF',
  params,
  pages: [
    { name: 'IMAGE', params: ['width', 'mono', 'bal'] },
    { name: 'OUT', params: ['out', 'mix'] },
  ],
  create({ sampleRate: sr }) {
    const xo = new Crossover(sr, 120);
    const width = new Ramp(1, 20, sr);
    const monoAmt = new Ramp(0, 20, sr); // 0 = side untouched, 1 = side's low band removed
    const logHz = new Ramp(Math.log2(120), 30, sr);
    const lg = new Ramp(1, 20, sr), rg = new Ramp(1, 20, sr);
    const out = new Ramp(1, 20, sr);
    const mix = new Ramp(1, 20, sr);
    let started = false;
    const setBal = (b: number, snap: boolean): void => { lg.set(b > 0 ? 1 - b : 1, snap); rg.set(b < 0 ? 1 + b : 1, snap); };
    return {
      param(id, v) {
        const snap = !started;
        switch (id) {
          case 'width': width.set(clamp(v, 0, 200) / 100, snap); break;
          case 'mono': {
            const hz = clamp(v, 0, 500);
            if (hz >= 20) { logHz.set(Math.log2(hz), snap || monoAmt.value === 0); monoAmt.set(1, snap); } else monoAmt.set(0, snap);
            if (snap || monoAmt.value === 0) xo.set(Math.pow(2, logHz.value));
            break;
          }
          case 'bal': setBal(clamp(v, -100, 100) / 100, snap); break;
          case 'out': out.set(dbToGain(clamp(v, -24, 12)), snap); break;
          case 'mix': mix.set(clamp(v, 0, 100) / 100, snap); break;
        }
      },
      panic() { xo.reset(); },
      render(o, off, frames, ctx) {
        started = true;
        const inp = ctx.input;
        for (let i = 0; i < frames; i++) {
          const j = (off + i) * 2;
          const xl = inp ? inp[j]! : 0, xr = inp ? inp[j + 1]! : 0;
          if (logHz.moving) xo.set(Math.pow(2, logHz.next()));
          const w = width.next(), ma = monoAmt.next(), gl = lg.next(), gr = rg.next(), g = out.next(), m = mix.next();
          let yl: number, yr: number;
          const mid = (xl + xr) * 0.5;
          let side = (xl - xr) * 0.5;
          xo.process(side); // always run, so turning MONO BELOW on has no start-up transient
          if (ma !== 0) side += ma * (xo.high - side);
          if (w === 1 && ma === 0) { yl = xl; yr = xr; } else if (w === 0) { yl = mid; yr = mid; } else { side *= w; yl = mid + side; yr = mid - side; }
          if (gl !== 1 || g !== 1) yl *= gl * g;
          if (gr !== 1 || g !== 1) yr *= gr * g;
          if (m === 1) { o[j] = yl; o[j + 1] = yr; } else { o[j] = xl + m * (yl - xl); o[j + 1] = xr + m * (yr - xr); }
        }
      },
    };
  },
};
