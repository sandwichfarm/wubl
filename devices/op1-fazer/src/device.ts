import { clamp, softclip, type ParamSpec } from '@wubl/device';
import { defineFx } from '@wubl/op1/module';

/**
 * fazer: a six-stage phaser (first-order allpasses summed with the dry signal),
 * swept by a sine LFO, with the right channel's sweep 90 degrees behind the left.
 * FREQ      the sweep's centre, 100 Hz .. ~9 kHz (exponential).
 * FEEDBACK  last stage back into the first, 0 .. 0.8: deeper notches, ringing peaks.
 * SPEED     LFO rate, 0.05 .. ~13 Hz (exponential).
 * DEPTH     how far the sweep goes either side of FREQ, 0 .. ±2.5 octaves. 0 is a still notch comb.
 * Inferred: the guide gives only the labels (fazer is a hidden OP-1 effect). Stage
 * count, ranges and stereo spread are ours. The page has no mix: the wet is the
 * whole phaser output (dry + allpass), and wubl adds MIX on page 2.
 */
export const params: readonly ParamSpec[] = [
  { id: 'freq', name: 'FREQ', min: 0, max: 99, default: 40, step: 1 },
  { id: 'feedback', name: 'FEEDBACK', min: 0, max: 99, default: 40, step: 1 },
  { id: 'speed', name: 'SPEED', min: 0, max: 99, default: 30, step: 1 },
  { id: 'depth', name: 'DEPTH', min: 0, max: 99, default: 60, step: 1 },
];
export const T1 = ['freq', 'feedback', 'speed', 'depth'] as const;

const STAGES = 6;

export const definition = defineFx({
  name: 'fazer',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  create(sr) {
    const sL = new Float64Array(STAGES); const sR = new Float64Array(STAGES);
    let started = false;
    let oct = 0; let octNow = 0; // log2 of centre / 100 Hz
    let fb = 0; let fbNow = 0;
    let depth = 0; let depthNow = 0;
    let rate = 0.5;
    let ph = 0; let yL = 0; let yR = 0;
    const fast = 1 - Math.exp(-1 / (0.02 * sr));
    const nyq = sr * 0.45;
    const coefOf = (f: number): number => { const t = Math.tan((Math.PI * clamp(f, 20, nyq)) / sr); return (t - 1) / (t + 1); };
    const chain = (s: Float64Array, x: number, a: number): number => {
      let u = x;
      for (let k = 0; k < STAGES; k++) {
        const y = a * u + s[k]!;
        let st = u - a * y;
        if (st < 1e-20 && st > -1e-20) st = 0;
        s[k] = st; u = y;
      }
      return u;
    };
    return {
      param(id, v) {
        const u = clamp(v / 99, 0, 1);
        if (id === 'freq') oct = u * 6.5;
        else if (id === 'feedback') fb = 0.8 * u;
        else if (id === 'speed') rate = 0.05 * Math.pow(256, u);
        else if (id === 'depth') depth = 2.5 * u;
        if (!started) { octNow = oct; fbNow = fb; depthNow = depth; }
      },
      panic() { sL.fill(0); sR.fill(0); yL = yR = 0; },
      wet(wet, input, off, frames) {
        started = true;
        const dph = rate / sr;
        for (let i = off; i < off + frames; i++) {
          const j = i * 2;
          octNow += (oct - octNow) * fast;
          fbNow += (fb - fbNow) * fast; if (Math.abs(fb - fbNow) < 1e-9) fbNow = fb;
          depthNow += (depth - depthNow) * fast; if (Math.abs(depth - depthNow) < 1e-9) depthNow = depth;
          ph += dph; if (ph >= 1) ph -= 1;
          const a = 2 * Math.PI * ph;
          const aL = coefOf(100 * Math.pow(2, octNow + depthNow * Math.sin(a)));
          const aR = coefOf(100 * Math.pow(2, octNow + depthNow * Math.cos(a)));
          const xl = input[j]!; const xr = input[j + 1]!;
          // only the feedback is clipped, so the dry path keeps its notches deep
          yL = chain(sL, xl + softclip(fbNow * yL), aL);
          yR = chain(sR, xr + softclip(fbNow * yR), aR);
          wet[j] = 0.5 * (xl + yL);
          wet[j + 1] = 0.5 * (xr + yR);
        }
      },
    };
  },
});
