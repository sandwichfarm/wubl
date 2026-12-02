import { DelayLine, clamp, softclip, type ParamSpec } from '@wubl/device';
import { defineFx } from '@wubl/op1/module';

/**
 * grid: a 3-D feedback plate. Four short delay lines are the edges of a box:
 * X, Y, the X-Y diagonal and a fourth edge between them. A 4×4 Hadamard matrix
 * mixes them back into each other, so echoes bounce round the grid as a metallic,
 * pitched resonance.
 * X SIZE      the box's X edge, 2 .. 50 ms (exponential).
 * Y SIZE      the box's Y edge, 2 .. 50 ms (exponential).
 * Z FEEDBACK  loop gain, 0 .. 0.97: from a few flutter echoes to a long ringing plate.
 * MIX         the page's own mix (dry ↔ grid), owned by the wubl wrapper.
 * Inferred: the guide gives only the labels. The four-line Hadamard network, the
 * edge lengths and the mild damping in the loop are ours. Size changes glide
 * (~60 ms one-pole), so turning X or Y bends the resonance.
 */
export const params: readonly ParamSpec[] = [
  { id: 'x', name: 'X SIZE', min: 0, max: 99, default: 45, step: 1 },
  { id: 'y', name: 'Y SIZE', min: 0, max: 99, default: 30, step: 1 },
  { id: 'z', name: 'Z FDBK', min: 0, max: 99, default: 60, step: 1 },
  { id: 'mix', name: 'MIX', min: 0, max: 99, default: 40, step: 1 },
];
export const T1 = ['x', 'y', 'z', 'mix'] as const;

const MAX_MS = 50;
export const sizeMs = (v: number): number => 2 * Math.pow(MAX_MS / 2, clamp(v, 0, 99) / 99);

export const definition = defineFx({
  name: 'grid',
  params,
  t1: T1,
  mix: 'mix',
  surface: { w: 480, h: 240 },
  create(sr) {
    // longest edge: the diagonal of a 50×50 box
    const len = Math.ceil(((MAX_MS * Math.SQRT2) / 1000) * sr) + 8;
    const lines = [0, 1, 2, 3].map(() => new DelayLine(len));
    const lp = new Float64Array(4);
    let started = false;
    let xT = 0; let yT = 0; let xN = 0; let yN = 0; // samples
    let g = 0; let gN = 0;
    const glide = 1 - Math.exp(-1 / (0.06 * sr));
    const fast = 1 - Math.exp(-1 / (0.02 * sr));
    const damp = 1 - Math.exp((-2 * Math.PI * 9000) / sr);
    const maxD = len - 4;
    return {
      param(id, v) {
        if (id === 'x') xT = (sizeMs(v) / 1000) * sr;
        else if (id === 'y') yT = (sizeMs(v) / 1000) * sr;
        else if (id === 'z') g = 0.97 * clamp(v / 99, 0, 1);
        if (!started) { xN = xT; yN = yT; gN = g; }
      },
      panic() { for (const l of lines) l.clear(); lp.fill(0); },
      wet(wet, input, off, frames) {
        started = true;
        const l0 = lines[0]!; const l1 = lines[1]!; const l2 = lines[2]!; const l3 = lines[3]!;
        for (let i = off; i < off + frames; i++) {
          const j = i * 2;
          xN += (xT - xN) * glide; yN += (yT - yN) * glide; gN += (g - gN) * fast; if (Math.abs(g - gN) < 1e-9) gN = g;
          const d2 = Math.min(maxD, Math.sqrt(xN * xN + yN * yN));
          const d3 = (xN + yN) * 0.618 + 1;
          lp[0] = lp[0]! + (l0.read(xN) - lp[0]!) * damp;
          lp[1] = lp[1]! + (l1.read(yN) - lp[1]!) * damp;
          lp[2] = lp[2]! + (l2.read(d2) - lp[2]!) * damp;
          lp[3] = lp[3]! + (l3.read(d3) - lp[3]!) * damp;
          for (let q = 0; q < 4; q++) if (lp[q]! < 1e-20 && lp[q]! > -1e-20) lp[q] = 0;
          const r0 = lp[0]!; const r1 = lp[1]!; const r2 = lp[2]!; const r3 = lp[3]!;
          // orthonormal 4×4 Hadamard: energy-preserving, so gain < 1 always decays
          const a = r0 + r1; const b = r0 - r1; const c = r2 + r3; const d = r2 - r3;
          const k = 0.5 * gN;
          const xl = input[j]! * 0.5; const xr = input[j + 1]! * 0.5;
          let w0 = softclip(xl + k * (a + c)); let w1 = softclip(xr + k * (b + d));
          let w2 = softclip(xl + k * (a - c)); let w3 = softclip(xr + k * (b - d));
          if (w0 < 1e-20 && w0 > -1e-20) w0 = 0;
          if (w1 < 1e-20 && w1 > -1e-20) w1 = 0;
          if (w2 < 1e-20 && w2 > -1e-20) w2 = 0;
          if (w3 < 1e-20 && w3 > -1e-20) w3 = 0;
          l0.write(w0); l1.write(w1); l2.write(w2); l3.write(w3);
          wet[j] = 0.9 * (r0 + r2);
          wet[j + 1] = 0.9 * (r1 + r3);
        }
      },
    };
  },
});
