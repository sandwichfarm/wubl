import { Svf, clamp, type ParamSpec } from '@wubl/device';
import { defineSynth, type VoiceCore } from '@wubl/op1/module';

/**
 * dr wave: 8-bit waves drawn in the frequency domain. Each wave is built from
 * its harmonic series (as many harmonics as the table can hold), then stored
 * as 8-bit samples in a short table that is read without interpolation, so
 * shorter tables step harder and sound more like an old sound chip.
 *   Q WAVE    type and length, in four zones as on screen: sine, triangle,
 *             saw, square. Turning further within a zone shortens the table
 *             256 → 128 → 64 → 32 → 16 → 8 samples (fewer harmonics, more steps).
 *   W FILTER  a key-tracked lowpass that rounds the steps off: 0 is open,
 *             99 leaves little above the fundamental.
 *   E PHASE   bends the wave's phase (phase distortion): the first half-cycle
 *             is squeezed into a shorter time, so the wave leans and brightens.
 *   R CHORUS  two more readers of the same wave, detuned up and down with a
 *             slow drift, one on each side: from mono to a wide, beating chorus.
 * The guide gives only the labels (wave type and length, filter, phase,
 * chorus); the four types follow the screen's trace, while the table lengths
 * and reading "phase" as phase distortion are inferred.
 */
export const params: readonly ParamSpec[] = [
  { id: 'wave', name: 'WAVE', min: 0, max: 99, default: 55, step: 1 },
  { id: 'filter', name: 'FILTER', min: 0, max: 99, default: 20, step: 1 },
  { id: 'phase', name: 'PHASE', min: 0, max: 99, default: 0, step: 1 },
  { id: 'chorus', name: 'CHORUS', min: 0, max: 99, default: 30, step: 1 },
];
export const T1 = ['wave', 'filter', 'phase', 'chorus'] as const;

const LENGTHS = [256, 128, 64, 32, 16, 8] as const;

/** Harmonic h's amplitude for wave type t (0 sine, 1 triangle, 2 saw, 3 square). */
function amp(t: number, h: number): number {
  switch (t) {
    case 0: return h === 1 ? 1 : 0;
    case 1: return h % 2 ? (((h - 1) / 2) % 2 ? -1 : 1) / (h * h) : 0;
    case 2: return (h % 2 ? 1 : -1) / h;
    default: return h % 2 ? 1 / h : 0;
  }
}

/** Build one 8-bit table: inverse DFT of the type's spectrum up to N/2 - 1 harmonics, normalised, quantised to 256 levels. */
function build(t: number, n: number): Float32Array {
  const tab = new Float32Array(n);
  let peak = 0;
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (let h = 1; h < n / 2; h++) { const a = amp(t, h); if (a) s += a * Math.sin((2 * Math.PI * h * k) / n); }
    tab[k] = s; peak = Math.max(peak, Math.abs(s));
  }
  for (let k = 0; k < n; k++) tab[k] = Math.round((tab[k]! / peak) * 127) / 127;
  return tab;
}

/** All 4 × 6 tables, built once. */
const TABLES: Float32Array[] = [];
for (let t = 0; t < 4; t++) for (const n of LENGTHS) TABLES.push(build(t, n));

/** Which table a WAVE unit value selects (same zones the screen draws). */
export function tableIndex(u: number): number {
  const qq = clamp(u, 0, 1) * 4;
  const type = Math.min(3, Math.floor(qq));
  const len = Math.min(LENGTHS.length - 1, Math.floor((qq - type) * LENGTHS.length));
  return type * LENGTHS.length + len;
}

export const definition = defineSynth({
  name: 'dr wave',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  gain: 0.3,
  create(sr) {
    const p = { tab: TABLES[tableIndex(55 / 99)]!, filt: 0.2, d: 0.5, ch: 0.3 };
    const lfoInc = (0.3 * 8) / sr;
    /** Phase distortion: the first half-cycle takes `d` of the period. */
    const warp = (x: number): number => (x < p.d ? (x * 0.5) / p.d : 0.5 + ((x - p.d) * 0.5) / (1 - p.d));
    class Voice implements VoiceCore {
      readonly fl = new Svf(sr); readonly fr = new Svf(sr);
      ph = 0.25; pa = 0.58; pb = 0.91; lfo = 0; k = 0; up = 1; dn = 1; first = true;
      constructor(i: number) { this.lfo = i * 0.23; }
      start(_vel: number, _hz: number, retrig: boolean): void {
        if (!retrig) return;
        this.ph = 0.25; this.pa = 0.58; this.pb = 0.91; this.k = 0; this.first = true;
        this.fl.reset(); this.fr.reset();
      }
      tick(hz: number, o: Float32Array): void {
        if (this.k-- <= 0) {
          this.k = 7;
          this.lfo += lfoInc; if (this.lfo >= 1) this.lfo -= 1;
          const c = p.ch * 0.009 * (1 + 0.35 * Math.sin(2 * Math.PI * this.lfo));
          this.up = 1 + c; this.dn = 1 - c;
          const fc = Math.min(sr * 0.45, 30 + hz * Math.pow(2, (1 - p.filt) * 7.5));
          this.fl.set(fc, 0.12); this.fr.set(fc, 0.12);
        }
        const tab = p.tab; const n = tab.length;
        const m = tab[(warp(this.ph) * n) | 0]!;
        const g = p.ch;
        let l = m; let r = m;
        if (g > 0) {
          const a = tab[(warp(this.pa) * n) | 0]!; const b = tab[(warp(this.pb) * n) | 0]!;
          const keep = 1 - 0.35 * g;
          l = m * keep + a * 0.55 * g; r = m * keep + b * 0.55 * g;
        }
        if (this.first) { this.first = false; if (l === 0) l = 1 / 127; if (r === 0) r = 1 / 127; }
        const inc = hz / sr;
        this.ph += inc; if (this.ph >= 1) this.ph -= 1;
        this.pa += inc * this.up; if (this.pa >= 1) this.pa -= 1;
        this.pb += inc * this.dn; if (this.pb >= 1) this.pb -= 1;
        this.fl.process(l); this.fr.process(r);
        o[0] = this.fl.lp; o[1] = this.fr.lp;
      }
    }
    let vi = 0;
    return {
      param(id, v) {
        const u = clamp(v / 99, 0, 1);
        if (id === 'wave') p.tab = TABLES[tableIndex(u)]!;
        else if (id === 'filter') p.filt = u;
        else if (id === 'phase') p.d = 0.5 - u * 0.44;
        else if (id === 'chorus') p.ch = u;
      },
      voice: () => new Voice(vi++),
    };
  },
});
