import { DelayLine, clamp, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/** Linear ramp that lands exactly on its target. */
class Ramp {
  value: number; target: number;
  private inc = 0; private left = 0; private readonly n: number;
  constructor(v: number, ms: number, sr: number) { this.value = this.target = v; this.n = Math.max(1, Math.round((ms / 1000) * sr)); }
  set(t: number, snap = false): void {
    this.target = t;
    if (snap) { this.value = t; this.left = 0; return; }
    this.left = this.n; this.inc = (t - this.value) / this.n;
  }
  next(): number {
    if (this.left > 0) this.value = --this.left === 0 ? this.target : this.value + this.inc;
    return this.value;
  }
}

// Freeverb tunings (samples at 44.1 kHz), scaled to the running rate.
const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASSES = [556, 441, 341, 225];
const SPREAD = 23;
const FIXED_GAIN = 0.015;
const WET_SCALE = 3;

/** Eight damped feedback combs into four series allpasses, per side.
 * Store the delay lines back to back with independent read/write heads. */
class Tank {
  private readonly data: Float32Array;
  private readonly pos: Int32Array;
  private readonly begin: Int32Array;
  private readonly end: Int32Array;
  private readonly filtered = new Float64Array(COMBS.length);

  constructor(sr: number, spread: number) {
    const k = sr / 44100;
    let frames = 0;
    this.end = Int32Array.from([...COMBS, ...ALLPASSES], n => frames += Math.round((n + spread) * k));
    this.begin = Int32Array.from(this.end, (_, i) => this.end[i - 1] ?? 0);
    this.pos = this.begin.slice();
    this.data = new Float32Array(frames);
  }

  process(x: number, fb: number, damp: number): number {
    const { data, pos, begin, end, filtered } = this;
    let sum = 0;
    for (let c = 0; c < 8; c++) {
      const i = pos[c]!;
      const y = data[i]!;
      const s = y * (1 - damp) + filtered[c]! * damp;
      filtered[c] = s;
      data[i] = x + s * fb;
      pos[c] = i + 1 === end[c] ? begin[c]! : i + 1;
      sum += y;
    }
    for (let a = 8; a < 12; a++) {
      const i = pos[a]!;
      const b = data[i]!;
      data[i] = sum + b * 0.5;
      sum = b - sum;
      pos[a] = i + 1 === end[a] ? begin[a]! : i + 1;
    }
    return sum;
  }
  clear(): void { this.data.fill(0); this.filtered.fill(0); }
}

export const params: readonly ParamSpec[] = [
  { id: 'size', name: 'SIZE', min: 0, max: 100, default: 62, unit: '%' },
  { id: 'damp', name: 'DAMP', min: 0, max: 100, default: 45, unit: '%' },
  { id: 'pre', name: 'PRE', min: 1, max: 250, default: 14, curve: 'exp', unit: 'ms' },
  { id: 'mix', name: 'MIX', min: 0, max: 100, default: 25, unit: '%' },
  { id: 'width', name: 'WIDTH', min: 0, max: 100, default: 100, unit: '%' },
];

export const definition: DeviceDefinition = {
  name: 'fx-reverb',
  role: 'effect',
  offlineSpans: true,
  color: '#1FD18A',
  params,
  pages: [
    { name: 'REVERB', params: ['size', 'damp', 'pre', 'mix'] },
    { name: 'STEREO', params: ['width'] },
  ],
  create({ sampleRate: sr }) {
    const tl = new Tank(sr, 0); const tr = new Tank(sr, SPREAD);
    const preLine = new DelayLine(Math.ceil(0.26 * sr) + 4);
    const size = new Ramp(0.62, 50, sr); const damp = new Ramp(0.45, 50, sr);
    const mix = new Ramp(0.25, 20, sr); const width = new Ramp(1, 20, sr);
    let preTarget = (14 / 1000) * sr; let pre = preTarget;
    const preGlide = 1 - Math.exp(-1 / (0.05 * sr));
    let started = false;
    return {
      param(id, v) {
        switch (id) {
          case 'size': size.set(clamp(v, 0, 100) / 100, !started); break;
          case 'damp': damp.set(clamp(v, 0, 100) / 100, !started); break;
          case 'mix': mix.set(clamp(v, 0, 100) / 100, !started); break;
          case 'width': width.set(clamp(v, 0, 100) / 100, !started); break;
          case 'pre': preTarget = (clamp(v, 1, 250) / 1000) * sr; if (!started) pre = preTarget; break;
        }
      },
      panic() { tl.clear(); tr.clear(); preLine.clear(); },
      render(out, off, frames, ctx) {
        started = true;
        const inp = ctx.input;
        for (let i = 0; i < frames; i++) {
          const j = (off + i) * 2;
          const xl = inp ? inp[j]! : 0; const xr = inp ? inp[j + 1]! : 0;
          const fb = 0.7 + 0.28 * size.next(); const dp = 0.4 * damp.next();
          const m = mix.next(); const w = width.next();
          pre += (preTarget - pre) * preGlide;
          preLine.write((xl + xr) * FIXED_GAIN);
          const p = preLine.read(pre);
          const rl = tl.process(p, fb, dp); const rr = tr.process(p, fb, dp);
          const w1 = WET_SCALE * (0.5 + 0.5 * w); const w2 = WET_SCALE * (0.5 - 0.5 * w);
          out[j] = xl + m * (rl * w1 + rr * w2 - xl);
          out[j + 1] = xr + m * (rr * w1 + rl * w2 - xr);
        }
      },
    };
  },
};
