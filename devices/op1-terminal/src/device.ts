import { Noise, Smoother, clamp, type ParamSpec } from '@wubl/device';
import { defineFx } from '@wubl/op1/module';

/**
 * terminal: a bit crusher (OP-1 Field).
 * RATE  (Q, "khz") the sample rate the input is re-sampled at, 0.2 .. 44.1 kHz,
 *       with no anti-alias filter, so it folds over the way a crusher should.
 * BITS  (W) word length, 1.0 .. 16.0; fractional bits give in-between step sizes.
 * MODEL (E) the character of the converter, 1 .. 9 (inferred: the guide gives
 *       only the name). 1 round (classic), 2 truncate (floor, gritty and
 *       asymmetric), 3 mu-law companding (telephone-like, fine near zero),
 *       4 interpolating (linear between held samples, softer aliasing),
 *       5 dithered (TPDF noise, hissy but smooth), 6 bit-flip (the LSBs XORed
 *       with a pattern, digital garbage), 7 overflow (driven and wrapped
 *       around like an integer overflow), 8 noise-shaped (error feedback, the
 *       noise pushed up high), 9 delta (1-bit slope modulator, step from BITS).
 * MIX   (R) the OP-1 page's own dry/wet, 0 .. 99.
 * The kHz/bits ranges and the nine models are inferred.
 */
export const params: readonly ParamSpec[] = [
  { id: 'rate', name: 'RATE', min: 0.2, max: 44.1, default: 11, step: 0.1, curve: 'exp', unit: '' },
  { id: 'bits', name: 'BITS', min: 1, max: 16, default: 6, step: 0.1, unit: '' },
  { id: 'model', name: 'MODEL', min: 1, max: 9, default: 1, step: 1 },
  { id: 'mix', name: 'MIX', min: 0, max: 99, default: 80, step: 1 },
];
export const T1 = ['rate', 'bits', 'model', 'mix'] as const;

export const definition = defineFx({
  name: 'terminal',
  params,
  t1: T1,
  mix: 'mix',
  surface: { w: 480, h: 240 },
  create(sr) {
    let rate = 11000; let model = 1;
    const bits = new Smoother(6, 20, sr);
    let started = false;
    // per channel: hold state, previous held (model 4), error (model 8), delta accumulator (model 9)
    const held = new Float64Array(2); const prev = new Float64Array(2);
    const err = new Float64Array(2); const acc = new Float64Array(2);
    let phase = 1; // due: the very first sample is latched
    let cnt = 0;
    const noise = new Noise(0x7e3a11);
    const MU = 255; const LMU = Math.log(1 + MU);
    let L = 32; // half the number of levels

    const quant = (x: number, c: number): number => {
      switch (model) {
        case 2: return Math.floor(x * L) / L;
        case 3: {
          const s = x < 0 ? -1 : 1;
          const m = Math.log(1 + MU * Math.abs(x)) / LMU;
          const qm = Math.round(m * L) / L;
          return (s * (Math.pow(1 + MU, qm) - 1)) / MU;
        }
        case 5: return Math.round(x * L + (noise.next() + noise.next()) * 0.5) / L;
        case 6: {
          const k = Math.round(x * L) | 0;
          const pat = k === 0 ? 0 : ((cnt * 0x9e3779b1) >>> 29) & 3; // silence stays silent
          return clamp((k ^ pat) / L, -1, 1);
        }
        case 7: {
          let y = Math.round(x * 1.8 * L) / L;
          y = ((((y + 1) % 2) + 2) % 2) - 1;
          return y;
        }
        case 8: {
          const v = x - err[c]!;
          const y = Math.round(v * L) / L;
          err[c] = clamp(y - v, -1, 1);
          return y;
        }
        case 9: {
          const step = 1.5 / Math.max(1, L);
          const d = x - acc[c]!;
          // a dead band, so silence does not idle as a tone
          const a = acc[c]! * 0.995 + (d > step * 0.5 ? step : d < -step * 0.5 ? -step : 0);
          acc[c] = clamp(a, -1, 1);
          return acc[c]!;
        }
        default: return Math.round(x * L) / L;
      }
    };

    return {
      param(id, v) {
        if (id === 'rate') rate = clamp(v, 0.2, 44.1) * 1000;
        else if (id === 'bits') { const b = clamp(v, 1, 16); bits.target = b; if (!started) bits.value = b; }
        else if (id === 'model') model = clamp(Math.round(v), 1, 9);
      },
      panic() { held.fill(0); prev.fill(0); err.fill(0); acc.fill(0); phase = 1; },
      wet(wet, input, off, frames) {
        started = true;
        const inc = rate / sr;
        for (let i = off; i < off + frames; i++) {
          const j = i * 2;
          L = Math.pow(2, bits.next() - 1);
          if (phase >= 1) {
            phase -= Math.floor(phase);
            cnt++;
            for (let c = 0; c < 2; c++) {
              prev[c] = held[c]!;
              held[c] = clamp(quant(clamp(input[j + c]!, -1, 1), c), -1, 1);
            }
          }
          if (model === 4) {
            const f = Math.min(1, phase);
            wet[j] = prev[0]! + (held[0]! - prev[0]!) * f;
            wet[j + 1] = prev[1]! + (held[1]! - prev[1]!) * f;
          } else {
            wet[j] = held[0]!;
            wet[j + 1] = held[1]!;
          }
          phase += inc;
        }
      },
    };
  },
});
