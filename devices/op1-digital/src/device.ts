import { clamp, type ParamSpec } from '@wubl/device';
import { defineSynth, type VoiceCore } from '@wubl/op1/module';

/**
 * digital: raw, unfiltered digital tones. Each voice is a sine pushed through
 * a sine waveshaper, plus a second (stereo pair of) oscillator an octave step
 * away, then a sample-rate and bit-depth crusher. Nothing is band-limited on
 * purpose: the aliasing is the character.
 *   Q WAVE SHAPER  drive into a sin(sin) shaper: 0 is a rounded sine, up it
 *                  folds over and over into bright, glassy digital harmonics.
 *   W OCTAVE       the second oscillator's octave, in five zones:
 *                  -2, -1, 0, +1, +2 octaves from the note.
 *   E DETUNE       the second oscillator detunes (0..40 cents, in opposite
 *                  directions on L and R, so it widens); from the middle up it
 *                  crossfades from a plain mix to a ring modulation of the two.
 *   R DIGITAL      "digitalness": bit depth falls 16 → 3 bits and the sample
 *                  rate drops by up to 32x (sample-and-hold), more and more crunchy.
 * The guide gives only the labels (wave shaper, octave, detune and ring
 * modulation, digitalness); the exact curves, the five octave zones and the
 * detune-then-ring split of E are inferred.
 */
export const params: readonly ParamSpec[] = [
  { id: 'shape', name: 'SHAPER', min: 0, max: 99, default: 30, step: 1 },
  { id: 'octave', name: 'OCTAVE', min: 0, max: 99, default: 70, step: 1 },
  { id: 'detune', name: 'DETUNE', min: 0, max: 99, default: 25, step: 1 },
  { id: 'digital', name: 'DIGITAL', min: 0, max: 99, default: 20, step: 1 },
];
export const T1 = ['shape', 'octave', 'detune', 'digital'] as const;

/** Sine table, 1 cycle, with a guard point for linear interpolation. */
const TN = 4096;
const SIN = new Float32Array(TN + 1);
for (let i = 0; i <= TN; i++) SIN[i] = Math.sin((2 * Math.PI * i) / TN);
/** sin(2π·c) for any c (cycles). */
function sinc(c: number): number {
  const f = (c - Math.floor(c)) * TN;
  const i = f | 0;
  const a = SIN[i]!;
  return a + (SIN[i + 1]! - a) * (f - i);
}

/** Start phase of every oscillator (the first sample of a note is also forced non-zero after quantising). */
const PH0 = 0.19;

export const definition = defineSynth({
  name: 'digital',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  gain: 0.3,
  create(sr) {
    const p = { drive: 1, oct: 2, cents: 10, ring: 0, levels: 32768, hold: 1 };
    class Voice implements VoiceCore {
      a = PH0; b1 = PH0; b2 = PH0;
      cnt = 1; hl = 0; hr = 0; first = true;
      start(_vel: number, _hz: number, retrig: boolean): void {
        if (!retrig) return;
        this.a = PH0; this.b1 = PH0; this.b2 = PH0;
        this.cnt = 1; this.hl = 0; this.hr = 0; this.first = true;
      }
      tick(hz: number, o: Float32Array): void {
        // decimator: only compute a new sample when the hold counter rolls over
        this.cnt += 1 / p.hold;
        const inc = hz / sr;
        const oc = p.oct;
        const det = Math.pow(2, p.cents / 1200);
        const ib1 = inc * oc * det; const ib2 = inc * oc / det;
        if (this.cnt >= 1) {
          this.cnt -= Math.floor(this.cnt);
          const d = p.drive * 0.25;
          // sin(π/2 · drive · sin x): the shaper, in cycles
          const a = sinc(d * sinc(this.a));
          const b1 = sinc(d * sinc(this.b1));
          const b2 = sinc(d * sinc(this.b2));
          const r = p.ring;
          let l = (1 - r) * (a + 0.7 * b1) * 0.6 + r * a * b1;
          let rr = (1 - r) * (a + 0.7 * b2) * 0.6 + r * a * b2;
          const L = p.levels;
          l = Math.round(l * L) / L; rr = Math.round(rr * L) / L;
          // never let quantising swallow the very first sample of a note
          if (this.first) { this.first = false; if (l === 0) l = 1 / L; if (rr === 0) rr = 1 / L; }
          this.hl = l; this.hr = rr;
        }
        this.a += inc; if (this.a >= 1) this.a -= 1;
        this.b1 += ib1; if (this.b1 >= 1) this.b1 -= Math.floor(this.b1);
        this.b2 += ib2; if (this.b2 >= 1) this.b2 -= Math.floor(this.b2);
        o[0] = this.hl; o[1] = this.hr;
      }
    }
    return {
      param(id, v) {
        const u = clamp(v / 99, 0, 1);
        if (id === 'shape') p.drive = 1 + u * u * 9;
        else if (id === 'octave') p.oct = Math.pow(2, Math.min(4, Math.floor(u * 5)) - 2);
        else if (id === 'detune') { p.cents = u * 40; p.ring = clamp((u - 0.5) * 2, 0, 1); }
        else if (id === 'digital') { p.levels = Math.pow(2, 15 - u * 13); p.hold = 1 + u * u * 31; }
      },
      voice: () => new Voice(),
    };
  },
});
