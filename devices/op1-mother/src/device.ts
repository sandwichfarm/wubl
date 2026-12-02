import { DelayLine, clamp, softclip, type ParamSpec } from '@wubl/device';
import { defineFx } from '@wubl/op1/module';

/**
 * mother: a reverb. An eight-line feedback delay network (Hadamard mixing,
 * damped per line) behind a pre-delay, with a gate on the tail.
 * DISTANCE  how far away the room sounds: room size ×0.4 .. ×1.6, pre-delay 0 .. 80 ms
 *           and decay (RT60) 0.5 .. 6 s all grow together.
 * GATE      gated-reverb hold: after the input falls silent the tail is held for
 *           40 ms .. 1.6 s and then shut (15 ms release). 99 is OFF, the full natural tail.
 * COLOR     tone: damping in the loop 1 .. 16 kHz, and as it gets brighter the lows
 *           are thinned (output low cut 20 .. 250 Hz). Low is dark and warm, high is bright and airy.
 * MIX       the page's own mix (dry ↔ reverb), owned by the wubl wrapper.
 * Inferred: the guide gives only the labels. Tying size, pre-delay and decay to one
 * DISTANCE knob, GATE as a hold-after-silence gate, and COLOR as a damping/low-cut
 * tilt are ours. Size changes glide (~150 ms), so DISTANCE moves are click-free.
 */
export const params: readonly ParamSpec[] = [
  { id: 'distance', name: 'DISTANCE', min: 0, max: 99, default: 50, step: 1 },
  { id: 'gate', name: 'GATE', min: 0, max: 99, default: 99, step: 1 },
  { id: 'color', name: 'COLOR', min: 0, max: 99, default: 50, step: 1 },
  { id: 'mix', name: 'MIX', min: 0, max: 99, default: 35, step: 1 },
];
export const T1 = ['distance', 'gate', 'color', 'mix'] as const;

const N = 8;
const BASE_MS = [29.7, 37.1, 41.1, 43.7, 53.3, 59.9, 67.1, 73.3];
const MAX_SIZE = 1.6;
const MAX_PRE_MS = 80;
const GAIN_EVERY = 32; // samples between decay-gain updates
const THRESH = 0.003; // about -50 dB

export const definition = defineFx({
  name: 'mother',
  params,
  t1: T1,
  mix: 'mix',
  surface: { w: 480, h: 240 },
  create(sr) {
    const base = BASE_MS.map((ms) => (ms / 1000) * sr);
    const lines = base.map((b) => new DelayLine(Math.ceil(b * MAX_SIZE) + 8));
    const preL = new DelayLine(Math.ceil((MAX_PRE_MS / 1000) * sr) + 8);
    const preR = new DelayLine(Math.ceil((MAX_PRE_MS / 1000) * sr) + 8);
    const v = new Float64Array(N); const lp = new Float64Array(N); const gain = new Float64Array(N);
    let started = false;
    let size = 1; let sizeN = 1; let pre = 1; let preN = 1; let rt = 2; let rtN = 2;
    let holdN = 0; let gateOff = true; let hold = 0; let gateG = 1; let env = 0;
    let dampA = 0.5; let dampN = 0.5; let hpA = 0.01; let hpN = 0.01; let hpL = 0; let hpR = 0;
    let n = 0;
    const glide = 1 - Math.exp(-1 / (0.15 * sr));
    const envRel = 1 - Math.exp(-1 / (0.03 * sr));
    const gAtk = 1 - Math.exp(-1 / (0.001 * sr));
    const gRel = 1 - Math.exp(-1 / (0.015 * sr));
    const updateGains = (): void => {
      for (let k = 0; k < N; k++) gain[k] = Math.pow(10, (-3 * base[k]! * sizeN) / (rtN * sr));
    };
    return {
      param(id, val) {
        const u = clamp(val / 99, 0, 1);
        if (id === 'distance') {
          size = 0.4 + 1.2 * u;
          pre = Math.max(1, (u * MAX_PRE_MS / 1000) * sr);
          rt = 0.5 * Math.pow(12, u);
        } else if (id === 'gate') {
          gateOff = val >= 99;
          holdN = Math.round(0.04 * Math.pow(40, clamp(val / 98, 0, 1)) * sr);
        } else if (id === 'color') {
          dampA = 1 - Math.exp((-2 * Math.PI * 1000 * Math.pow(16, u)) / sr);
          hpA = 1 - Math.exp((-2 * Math.PI * 20 * Math.pow(12.5, u)) / sr);
        }
        if (!started) { sizeN = size; preN = pre; rtN = rt; dampN = dampA; hpN = hpA; updateGains(); }
      },
      panic() {
        for (const l of lines) l.clear(); preL.clear(); preR.clear();
        lp.fill(0); v.fill(0); hpL = hpR = 0; env = 0; hold = 0;
      },
      wet(wet, input, off, frames) {
        started = true;
        for (let i = off; i < off + frames; i++) {
          const j = i * 2;
          sizeN += (size - sizeN) * glide; preN += (pre - preN) * glide; rtN += (rt - rtN) * glide;
          dampN += (dampA - dampN) * glide; hpN += (hpA - hpN) * glide;
          if (n++ % GAIN_EVERY === 0) updateGains();
          const xl = input[j]!; const xr = input[j + 1]!;
          preL.write(xl); preR.write(xr);
          const il = preL.read(preN) * 0.35; const ir = preR.read(preN) * 0.35;
          // read, damp, decay
          for (let k = 0; k < N; k++) {
            let y = lp[k]! + (lines[k]!.read(base[k]! * sizeN) - lp[k]!) * dampN;
            if (y < 1e-20 && y > -1e-20) y = 0;
            lp[k] = y;
            v[k] = y * gain[k]!;
          }
          // in-place fast Walsh-Hadamard, scaled to be orthonormal
          for (let h = 1; h < N; h <<= 1) {
            for (let a = 0; a < N; a += h << 1) {
              for (let b = a; b < a + h; b++) { const p = v[b]!; const q = v[b + h]!; v[b] = p + q; v[b + h] = p - q; }
            }
          }
          for (let k = 0; k < N; k++) {
            let w = softclip(v[k]! * 0.35355339059327373 + (k & 1 ? ir : il));
            if (w < 1e-20 && w > -1e-20) w = 0;
            lines[k]!.write(w);
          }
          let ol = (lp[0]! - lp[2]! + lp[4]! - lp[6]!) * 0.6;
          let or = (lp[1]! - lp[3]! + lp[5]! - lp[7]!) * 0.6;
          // colour: thin the lows as it brightens
          hpL += (ol - hpL) * hpN; hpR += (or - hpR) * hpN;
          if (hpL < 1e-20 && hpL > -1e-20) hpL = 0;
          if (hpR < 1e-20 && hpR > -1e-20) hpR = 0;
          ol -= hpL; or -= hpR;
          // gate: open while there is input, held for GATE after it goes quiet
          const a = Math.max(Math.abs(xl), Math.abs(xr));
          env = a > env ? a : env + (a - env) * envRel;
          if (env < 1e-9) env = 0;
          if (env > THRESH) hold = holdN + preN; else if (hold > 0) hold--;
          const gt = gateOff || hold > 0 ? 1 : 0;
          gateG += (gt - gateG) * (gt > gateG ? gAtk : gRel);
          if (Math.abs(gt - gateG) < 1e-9) gateG = gt;
          wet[j] = ol * gateG;
          wet[j + 1] = or * gateG;
        }
      },
    };
  },
});
