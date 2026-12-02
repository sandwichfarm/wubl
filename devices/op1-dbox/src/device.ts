import { Noise, Svf, clamp, softclip, type DeviceDefinition, type ParamSpec } from '@wubl/device';
import { meterSpan } from '@wubl/op1/module';

/**
 * dbox: a dual-oscillator drum synth where every key is its own drum.
 * The panel's knobs set the kit; each key scales them its own way (a kick
 * drops in pitch, a hat is mostly noise, a tom rings longer).
 *   Q PITCH       osc 1 tune, ±2 octaves around each key's base pitch
 *   W WAVEFORM    osc 1 shape: sine → triangle → saw → square → noise
 *   E ENVELOPE    osc 1 decay, short to long
 *   R CROSS MOD   osc 2 frequency-modulates osc 1 (and blends in), 0..7
 *   ⇧Q PITCH 2    osc 2 ratio to osc 1, 1/8 .. 1/1
 *   ⇧W WAVEFORM 2 osc 2 shape
 *   ⇧E ENVELOPE 2 osc 2 decay
 *   ⇧R FILTER     lowpass cutoff
 */
export const VOICES = ['KICK', 'SNARE', 'RIM', 'CLAP', 'HAT C', 'HAT O', 'TOM L', 'TOM H', 'COWBELL', 'ZAP', 'PERC', 'NOISE'] as const;
const BASE = 36;

/** Per-key character: base Hz, pitch drop (octaves), noise share, decay scale, osc2 level. */
const KEYS: readonly (readonly [number, number, number, number, number])[] = [
  [52, 2.2, 0.03, 1.0, 0.3],
  [190, 0.6, 0.55, 0.6, 0.6],
  [420, 0.3, 0.15, 0.2, 0.8],
  [900, 0.0, 0.85, 0.5, 0.2],
  [3200, 0.0, 0.92, 0.12, 0.6],
  [3200, 0.0, 0.92, 0.7, 0.6],
  [90, 0.9, 0.05, 0.9, 0.4],
  [150, 0.9, 0.05, 0.8, 0.4],
  [560, 0.0, 0.0, 0.5, 1.0],
  [700, 4.0, 0.0, 0.35, 0.5],
  [330, 0.4, 0.2, 0.3, 0.9],
  [1000, 0.0, 1.0, 0.6, 0.0],
];

export const params: readonly ParamSpec[] = [
  { id: 'pitch', name: 'PITCH', min: 0, max: 99, default: 50, step: 1 },
  { id: 'wave', name: 'WAVEFORM', min: 0, max: 99, default: 20, step: 1 },
  { id: 'env', name: 'ENVELOPE', min: 0, max: 99, default: 45, step: 1 },
  { id: 'xmod', name: 'CROSS', min: 0, max: 7, default: 2, step: 1 },
  { id: 'pitch2', name: 'PITCH 2', min: 0, max: 99, default: 60, step: 1 },
  { id: 'wave2', name: 'WAVE 2', min: 0, max: 99, default: 50, step: 1 },
  { id: 'env2', name: 'ENV 2', min: 0, max: 99, default: 30, step: 1 },
  { id: 'filter', name: 'FILTER', min: 0, max: 99, default: 85, step: 1 },
  { id: 'level', name: 'LEVEL', min: 0, max: 99, default: 75, step: 1 },
];
export const T1 = ['pitch', 'wave', 'env', 'xmod'] as const;
export const SHIFT = ['pitch2', 'wave2', 'env2', 'filter'] as const;

/** One cycle of the morphing shape, phase 0..1, shape 0..1 (sine, tri, saw, square, noise). */
function shape(ph: number, w: number, nz: number): number {
  const x = w * 4; const i = Math.min(3, Math.floor(x)); const f = x - i;
  const sine = Math.cos(2 * Math.PI * ph);
  const tri = 1 - 4 * Math.abs(ph - 0.5);
  const saw = 1 - 2 * ph;
  const sq = ph < 0.5 ? 1 : -1;
  const a = i === 0 ? sine : i === 1 ? tri : i === 2 ? saw : sq;
  const b = i === 0 ? tri : i === 1 ? saw : i === 2 ? sq : nz;
  return a + (b - a) * f;
}

class Drum {
  active = false; vel = 0; ph1 = 0; ph2 = 0; e1 = 0; e2 = 0; drop = 0; t = 0;
  readonly f: Svf;
  constructor(sr: number, readonly k: readonly [number, number, number, number, number]) { this.f = new Svf(sr); }
}

export const definition: DeviceDefinition = {
  name: 'dbox',
  role: 'instrument',
  color: '#2E5A94',
  voices: VOICES,
  params,
  pages: [{ name: 'DBOX', params: [...T1] }, { name: 'SHIFT', params: [...SHIFT] }, { name: 'LEVEL', params: ['level'] }],
  surface: { w: 480, h: 240 },
  create({ sampleRate: sr }) {
    const noise = new Noise(0xdb0c5eed);
    const drums = KEYS.map((k) => new Drum(sr, k));
    const p = { pitch: 0.5, wave: 0.2, env: 0.45, xmod: 2, pitch2: 0.6, wave2: 0.5, env2: 0.3, filter: 0.85, level: 0.75 };
    const decay = (u: number, scale: number): number => Math.exp(-6.9 / Math.max(1, (0.012 * Math.pow(150, u) * scale) * sr));
    const dropK = Math.exp(-1 / (0.03 * sr));
    return {
      noteOn(note, vel) {
        const d = drums[note - BASE];
        if (!d || !(vel > 0)) return;
        if (note - BASE === 4) drums[5]!.active = false; // closed hat chokes the open one
        if (note - BASE === 5) drums[4]!.active = false;
        d.active = true; d.vel = clamp(vel, 0, 1); d.ph1 = 0; d.ph2 = 0.25; d.e1 = 1; d.e2 = 1; d.drop = 1; d.t = 0;
        d.f.reset();
      },
      param(id, v) {
        const u = clamp(v / 99, 0, 1);
        if (id === 'xmod') p.xmod = clamp(Math.round(v), 0, 7);
        else if (id in p) (p as Record<string, number>)[id] = u;
      },
      panic() { for (const d of drums) d.active = false; },
      render(out, off, frames) {
        let any = false;
        for (const d of drums) {
          if (!d.active) continue;
          any = true;
          const [base, drop, nzMix, dscale, o2] = d.k;
          const tune = base * Math.pow(2, (p.pitch - 0.5) * 4);
          const ratio = Math.pow(2, (p.pitch2 - 1) * 3);
          const k1 = decay(p.env, dscale); const k2 = decay(p.env2, dscale);
          const xm = p.xmod / 7;
          const cutoff = 60 * Math.pow(300, p.filter);
          d.f.set(cutoff, 0.2);
          const g = d.vel * 0.7;
          for (let i = 0; i < frames; i++) {
            const nz = noise.next();
            const hz = tune * Math.pow(2, drop * d.drop * 2);
            const s2 = shape(d.ph2, p.wave2, nz);
            d.ph2 += (hz * ratio) / sr; if (d.ph2 >= 1) d.ph2 -= 1;
            const ph1 = d.ph1 + xm * 0.35 * s2 * d.e2;
            const s1 = shape(ph1 - Math.floor(ph1), p.wave, nz);
            d.ph1 += hz / sr; if (d.ph1 >= 1) d.ph1 -= 1;
            const tone = s1 * d.e1 + s2 * d.e2 * o2 * (0.3 + 0.7 * xm);
            const x = tone * (1 - nzMix) + nz * nzMix * d.e1;
            d.f.process(x);
            const y = d.f.lp * g;
            const j = (off + i) * 2; out[j] = out[j]! + y; out[j + 1] = out[j + 1]! + y;
            d.e1 *= k1; d.e2 *= k2; d.drop *= dropK;
            if (d.e1 < 1e-4 && d.e2 < 1e-4) { d.active = false; break; }
          }
        }
        if (!any) return;
        const lv = 0.4 + p.level * 1.2;
        for (let i = off * 2; i < (off + frames) * 2; i++) out[i] = softclip(out[i]! * lv);
        meterSpan(out, off, frames, sr);
      },
    };
  },
};
