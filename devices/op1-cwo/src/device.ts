import { DelayLine, clamp, softclip, type ParamSpec } from '@wubl/device';
import { defineFx } from '@wubl/op1/module';

/**
 * cwo: a frequency-shifting delay. Every echo goes through a single-sideband
 * frequency shifter on its way round the loop, so repeats climb (barber-pole)
 * instead of just repeating.
 * FREQ      the shift, 0 .. 1 kHz (squared curve: fine near 0). 0 is a plain delay.
 * DELAY     echo time, 20 ms .. 800 ms (exponential).
 * FEEDBACK  how much of the shifted echo goes round again, 0 .. 0.95.
 * SIDEBAND  how much of the lower (mirror) sideband joins the upper one:
 *           0 is a clean shift up, 99 is both sidebands equally, i.e. a ring modulator.
 * Inferred: the OP-1 guide gives only the labels. The ranges, the shift-in-the-loop
 * topology and SIDEBAND as an upper/lower blend are ours. The OP-1 page has no mix,
 * so the wet is dry plus echoes (as on the device) and wubl adds MIX on page 2.
 * Time and shift changes glide (one-pole, ~80 ms), which suits a pitch-bending delay.
 */
export const params: readonly ParamSpec[] = [
  { id: 'freq', name: 'FREQ', min: 0, max: 99, default: 30, step: 1 },
  { id: 'delay', name: 'DELAY', min: 0, max: 99, default: 40, step: 1 },
  { id: 'feedback', name: 'FEEDBACK', min: 0, max: 99, default: 45, step: 1 },
  { id: 'sideband', name: 'SIDEBAND', min: 0, max: 99, default: 0, step: 1 },
];
export const T1 = ['freq', 'delay', 'feedback', 'sideband'] as const;

const MAX_MS = 800;
export const delayMs = (v: number): number => 20 * Math.pow(MAX_MS / 20, clamp(v, 0, 99) / 99);
export const shiftHz = (v: number): number => 1000 * (clamp(v, 0, 99) / 99) ** 2;

// Olli Niemitalo's 90-degree phase-difference allpass pair (each section: a²·(x + y[n-2]) - x[n-2]).
const PATH_A = [0.6923878, 0.9360654322959, 0.988229522686, 0.9987488452737].map((a) => a * a);
const PATH_B = [0.4021921162426, 0.856171088242, 0.9722909545651, 0.9952884791278].map((a) => a * a);

/** One channel of the Hilbert pair: `re` and `im` are 90 degrees apart over ~20 Hz .. 20 kHz. */
class Hilbert {
  re = 0; im = 0;
  // per path: 4 sections × (x1, x2, y1, y2)
  private readonly a = new Float64Array(16);
  private readonly b = new Float64Array(16);
  private aPrev = 0;
  process(x: number): void {
    let u = x; let v = x;
    const a = this.a; const b = this.b;
    for (let k = 0; k < 4; k++) {
      const o = k * 4;
      const ya = PATH_A[k]! * (u + a[o + 3]!) - a[o + 1]!;
      a[o + 1] = a[o]!; a[o] = u; a[o + 3] = a[o + 2]!; a[o + 2] = ya; u = ya;
      const yb = PATH_B[k]! * (v + b[o + 3]!) - b[o + 1]!;
      b[o + 1] = b[o]!; b[o] = v; b[o + 3] = b[o + 2]!; b[o + 2] = yb; v = yb;
    }
    this.re = this.aPrev; this.aPrev = u; // path A one sample late
    this.im = v;
  }
  reset(): void { this.a.fill(0); this.b.fill(0); this.aPrev = this.re = this.im = 0; }
}

export const definition = defineFx({
  name: 'cwo',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  create(sr) {
    const len = Math.ceil((MAX_MS / 1000) * sr) + 8;
    const dl = new DelayLine(len); const dr = new DelayLine(len);
    const hl = new Hilbert(); const hr = new Hilbert();
    let started = false;
    let tTarget = (delayMs(40) / 1000) * sr; let tNow = tTarget;
    let fTarget = shiftHz(30); let fNow = fTarget;
    let fb = 0.45; let fbNow = fb; let sb = 0; let sbNow = 0;
    let ph = 0; // shifter phase, 0..1
    const glide = 1 - Math.exp(-1 / (0.08 * sr));
    const fast = 1 - Math.exp(-1 / (0.01 * sr));
    return {
      param(id, v) {
        if (id === 'freq') fTarget = shiftHz(v);
        else if (id === 'delay') tTarget = clamp((delayMs(v) / 1000) * sr, 2, len - 4);
        else if (id === 'feedback') fb = 0.95 * clamp(v / 99, 0, 1);
        else if (id === 'sideband') sb = clamp(v / 99, 0, 1);
        if (!started) { tNow = tTarget; fNow = fTarget; fbNow = fb; sbNow = sb; }
      },
      panic() { dl.clear(); dr.clear(); hl.reset(); hr.reset(); },
      wet(wet, input, off, frames) {
        started = true;
        for (let i = off; i < off + frames; i++) {
          const j = i * 2;
          const xl = input[j]!; const xr = input[j + 1]!;
          tNow += (tTarget - tNow) * glide;
          fNow += (fTarget - fNow) * glide;
          fbNow += (fb - fbNow) * fast; if (Math.abs(fb - fbNow) < 1e-9) fbNow = fb;
          sbNow += (sb - sbNow) * fast; if (Math.abs(sb - sbNow) < 1e-9) sbNow = sb;
          ph += fNow / sr; if (ph >= 1) ph -= 1;
          const c = Math.cos(2 * Math.PI * ph); const s = Math.sin(2 * Math.PI * ph);
          // upper sideband = re·cos + im·sin, lower = re·cos − im·sin (this pair: im leads re); blend, keep the level
          const norm = 1 / (1 + sbNow);
          hl.process(dl.read(tNow));
          hr.process(dr.read(tNow));
          const yl = (hl.re * c * (1 + sbNow) + hl.im * s * (1 - sbNow)) * norm;
          const yr = (hr.re * c * (1 + sbNow) + hr.im * s * (1 - sbNow)) * norm;
          let wl = softclip(xl + fbNow * yl); let wr = softclip(xr + fbNow * yr);
          if (wl < 1e-20 && wl > -1e-20) wl = 0;
          if (wr < 1e-20 && wr > -1e-20) wr = 0;
          dl.write(wl); dr.write(wr);
          wet[j] = xl + 0.8 * yl;
          wet[j + 1] = xr + 0.8 * yr;
        }
      },
    };
  },
});
