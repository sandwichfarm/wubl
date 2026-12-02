import { Noise, Svf, clamp, type ParamSpec } from '@wubl/device';
import { defineSynth, type VoiceCore } from '@wubl/op1/module';

/**
 * dna: noise synthesis from a "CPU ID". A fixed table of 16 bytes (wubl's
 * stand-in for the OP-1's chip ID) seeds a pseudo-random generator that grows
 * a 32-step single-cycle wave; the voice loops that wave at the note's pitch,
 * so a random strand of numbers becomes a pitched, grainy tone.
 *   Q FILTER        a resonant lowpass, 60 Hz .. 18 kHz.
 *   W WAVE NUMBER   which strand (0..99): each number grows a different wave
 *                   from the same CPU ID.
 *   E WAVE MODIFIER mutates the strand: crossfades each step toward a second
 *                   strand grown from (wave number, modifier). 0 = unmodified;
 *                   every value is its own mutation, stronger as it rises.
 *   R NOISE         white noise into the voice, and the same noise jitters
 *                   the wave's read position, from clean to hiss.
 * The guide gives only the labels (filter, wave number, wave modifier, noise)
 * and the CPU-ID screen; the generator, the strand length and how the
 * modifier mutates it are inferred.
 */
export const params: readonly ParamSpec[] = [
  { id: 'filter', name: 'FILTER', min: 0, max: 99, default: 60, step: 1 },
  { id: 'wave', name: 'WAVE NUM', min: 0, max: 99, default: 12, step: 1 },
  { id: 'mod', name: 'WAVE MOD', min: 0, max: 99, default: 20, step: 1 },
  { id: 'noise', name: 'NOISE', min: 0, max: 99, default: 10, step: 1 },
];
export const T1 = ['filter', 'wave', 'mod', 'noise'] as const;

/** The fixed "CPU ID" every strand grows from. */
export const CPU_ID = [0x44, 0x4e, 0x41, 0x3e, 0x05, 0x6d, 0xe3, 0x14, 0x4b, 0xd4, 0x5e, 0x36, 0xe4, 0x43, 0x4d, 0x35] as const;
const STEPS = 32;

/** xorshift32 step. */
const xs = (s: number): number => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; return s >>> 0; };

/** Grow one strand (STEPS values in -1..1) from the CPU ID and a seed, into `dst`. */
function grow(dst: Float32Array, seed: number): void {
  let s = (seed * 0x9e3779b1) >>> 0 || 1;
  for (let i = 0; i < STEPS; i++) {
    s = xs(s ^ (CPU_ID[i % CPU_ID.length]! << ((i * 5) % 24)));
    s = xs(s);
    // a random walk keeps neighbouring steps related, so strands sound like waves, not static
    const step = (s / 4294967296) * 2 - 1;
    dst[i] = i === 0 ? step : dst[i - 1]! * 0.55 + step * 0.8;
  }
}

export const definition = defineSynth({
  name: 'dna',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  gain: 0.5,
  create(sr) {
    const p = { cut: 60 * Math.pow(300, 60 / 99), noise: 0.1, n: 12, m: 20 };
    const a = new Float32Array(STEPS); const b = new Float32Array(STEPS);
    const table = new Float32Array(STEPS + 1); // + wrap point for interpolation
    const rebuild = (): void => {
      grow(a, p.n + 1);
      grow(b, 1000 + p.n * 101 + p.m * 7);
      const mm = Math.pow(p.m / 99, 0.7);
      let mean = 0;
      for (let i = 0; i < STEPS; i++) { table[i] = a[i]! * (1 - mm) + b[i]! * mm; mean += table[i]!; }
      mean /= STEPS;
      let peak = 1e-6;
      for (let i = 0; i < STEPS; i++) { table[i] = table[i]! - mean; peak = Math.max(peak, Math.abs(table[i]!)); }
      for (let i = 0; i < STEPS; i++) table[i] = table[i]! / peak;
      table[STEPS] = table[0]!;
    };
    rebuild();
    class Voice implements VoiceCore {
      readonly f = new Svf(sr);
      readonly noise: Noise;
      ph = 0; cut = p.cut; k = 0; first = true;
      constructor(i: number) { this.noise = new Noise(0xd7a00001 + i * 2654435761); }
      start(_vel: number, _hz: number, retrig: boolean): void {
        if (!retrig) return;
        this.ph = 0.1; this.cut = p.cut; this.k = 0; this.first = true;
        this.f.reset();
      }
      tick(hz: number, o: Float32Array): void {
        if (this.k-- <= 0) {
          this.k = 7;
          this.cut += (p.cut - this.cut) * 0.3;
          this.f.set(Math.min(this.cut, sr * 0.45), 0.35);
        }
        const nz = this.noise.next();
        const r = p.noise;
        let x = this.ph + nz * r * r * 0.03;
        x -= Math.floor(x);
        const fi = x * STEPS; const i = fi | 0;
        const w = table[i]! + (table[i + 1]! - table[i]!) * (fi - i);
        let s = w * (1 - 0.6 * r) + nz * r * 0.9;
        if (this.first) { this.first = false; if (s === 0) s = 1e-3; }
        this.ph += hz / sr; if (this.ph >= 1) this.ph -= 1;
        this.f.process(s);
        o[0] = this.f.lp; o[1] = this.f.lp;
      }
    }
    let vi = 0;
    return {
      param(id, v) {
        const u = clamp(v / 99, 0, 1);
        if (id === 'filter') p.cut = 60 * Math.pow(300, u);
        else if (id === 'noise') p.noise = u;
        else if (id === 'wave') { p.n = Math.round(clamp(v, 0, 99)); rebuild(); }
        else if (id === 'mod') { p.m = Math.round(clamp(v, 0, 99)); rebuild(); }
      },
      voice: () => new Voice(vi++),
    };
  },
});
