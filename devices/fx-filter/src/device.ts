import { Svf, softclip, clamp, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/** Linear ramp that lands exactly on its target in `ms` (so MIX = 0 is bit-exact dry). */
class Ramp {
  value: number; target: number;
  private inc = 0; private left = 0; private readonly n: number;
  constructor(v: number, ms: number, sr: number) { this.value = this.target = v; this.n = Math.max(1, Math.round((ms / 1000) * sr)); }
  get moving(): boolean { return this.left > 0; }
  set(t: number, snap = false): void {
    this.target = t;
    if (snap) { this.value = t; this.left = 0; return; }
    this.left = this.n; this.inc = (t - this.value) / this.n;
  }
  next(): number {
    if (this.left > 0) { this.value = --this.left === 0 ? this.target : this.value + this.inc; }
    return this.value;
  }
}

const TYPES = ['LP', 'BP', 'HP'] as const;

export const params: readonly ParamSpec[] = [
  { id: 'cutoff', name: 'CUTOFF', min: 20, max: 20000, default: 1200, curve: 'exp', unit: 'Hz' },
  { id: 'res', name: 'RES', min: 0, max: 100, default: 35, unit: '%' },
  { id: 'type', name: 'TYPE', min: 0, max: 2, default: 0, step: 1, options: TYPES },
  { id: 'drive', name: 'DRIVE', min: 0, max: 100, default: 10, unit: '%' },
  { id: 'mix', name: 'MIX', min: 0, max: 100, default: 100, unit: '%' },
];

export const definition: DeviceDefinition = {
  name: 'fx-filter',
  role: 'effect',
  offlineSpans: true,
  color: '#1FD18A',
  params,
  pages: [
    { name: 'FILTER', params: ['cutoff', 'res', 'type', 'drive'] },
    { name: 'MIX', params: ['mix'] },
  ],
  create({ sampleRate: sr }) {
    const fl = new Svf(sr); const fr = new Svf(sr);
    const logCut = new Ramp(Math.log2(1200), 20, sr);
    const res = new Ramp(0.35, 20, sr);
    const drive = new Ramp(0.1, 20, sr);
    const mix = new Ramp(1, 20, sr);
    let type = 0;
    let started = false;
    let k = 2;
    const setFilter = (): void => {
      const c = Math.pow(2, logCut.value); const r = clamp(res.value, 0, 1) * 0.97;
      fl.set(c, r); fr.set(c, r); k = 2 - 2 * r;
    };
    setFilter();
    const pick = (f: Svf): number => (type === 0 ? f.lp : type === 1 ? f.bp * k : f.hp);
    return {
      param(id, v) {
        switch (id) {
          case 'cutoff': logCut.set(Math.log2(clamp(v, 20, 20000)), !started); break;
          case 'res': res.set(clamp(v, 0, 100) / 100, !started); break;
          case 'type': type = clamp(Math.round(v), 0, 2); break;
          case 'drive': drive.set(clamp(v, 0, 100) / 100, !started); break;
          case 'mix': mix.set(clamp(v, 0, 100) / 100, !started); break;
        }
        if (!started) setFilter();
      },
      panic() { fl.reset(); fr.reset(); },
      render(out, off, frames, ctx) {
        started = true;
        const inp = ctx.input;
        for (let i = 0; i < frames; i++) {
          const j = (off + i) * 2;
          const xl = inp ? inp[j]! : 0; const xr = inp ? inp[j + 1]! : 0;
          if (logCut.moving || res.moving) { logCut.next(); res.next(); setFilter(); }
          const d = drive.next(); const m = mix.next();
          let wl = xl, wr = xr;
          if (d > 1e-4) { const g = 1 + d * 9; const comp = 1 / Math.sqrt(g); wl = softclip(xl * g) * comp; wr = softclip(xr * g) * comp; }
          fl.process(wl); fr.process(wr);
          const yl = pick(fl); const yr = pick(fr);
          out[j] = xl + m * (yl - xl);
          out[j + 1] = xr + m * (yr - xr);
        }
      },
    };
  },
};
