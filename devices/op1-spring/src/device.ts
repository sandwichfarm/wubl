import { DelayLine, Smoother, Svf, clamp, softclip, type ParamSpec } from '@wubl/device';
import { defineFx } from '@wubl/op1/module';

/**
 * spring: a spring reverb tank with two springs, L and R.
 * Each spring is a feedback loop: a cascade of 32 stretched allpass filters
 * (z^-K, K ~ sr / 9.6 kHz, so the dispersion sits below ~4.8 kHz) and a delay.
 * The allpasses hold the low frequencies back longer than the highs, and since
 * they sit inside the loop the spread grows with every round trip: the
 * descending "pew" chirp of a real spring.
 * TONE    (Q) the tank's colour: output lowpass 1.2 .. 8 kHz, dark to bright.
 * TURNS   (W) how long and coiled the springs are: loop delay 25 .. 60 ms and
 *         allpass strength (more dispersion, a stronger chirp).
 * DAMPING (E) how fast the springs settle: loop gain 0.88 .. 0.4 and a loop
 *         lowpass 6.5 kHz .. 2.2 kHz.
 * MIX     (R) the OP-1 page's own dry/wet, 0 .. 99.
 * Inferred: the ranges, and how TURNS works: the chain keeps 32 stages (no clicks
 * from stages switching in and out) and TURNS moves their coefficient and the delay.
 */
export const params: readonly ParamSpec[] = [
  { id: 'tone', name: 'TONE', min: 0, max: 99, default: 50, step: 1 },
  { id: 'turns', name: 'TURNS', min: 0, max: 99, default: 50, step: 1 },
  { id: 'damping', name: 'DAMPING', min: 0, max: 99, default: 40, step: 1 },
  { id: 'mix', name: 'MIX', min: 0, max: 99, default: 40, step: 1 },
];
export const T1 = ['tone', 'turns', 'damping', 'mix'] as const;

const STAGES = 32;

export const definition = defineFx({
  name: 'spring',
  params,
  t1: T1,
  mix: 'mix',
  surface: { w: 480, h: 240 },
  create(sr) {
    const K = Math.max(2, Math.round(sr / 9600));
    const maxD = Math.ceil(0.075 * sr) + 4;
    const spr = [0, 1].map((c) => ({
      xh: new Float32Array(STAGES * K), yh: new Float32Array(STAGES * K),
      dl: new DelayLine(maxD), back: 0, lp: 0, dc: 0, dcIn: 0,
      len: c === 0 ? 1 : 1.13, // R is a slightly longer spring
      inHp: new Svf(sr), outLp: new Svf(sr),
    }));
    let idx = 0; let n = 0; let started = false;
    const tone = new Smoother(0.5, 30, sr);
    const turns = new Smoother(0.5, 60, sr);
    const damp = new Smoother(0.4, 30, sr);
    let a = -0.6; let fb = 0.7; let lpA = 0.5;
    const dcA = 1 - Math.exp((-2 * Math.PI * 60) / sr);
    for (const s of spr) s.inHp.set(140, 0.1);
    const set = (s: Smoother, v: number): void => { const u = clamp(v / 99, 0, 1); s.target = u; if (!started) s.value = u; };
    return {
      param(id, v) {
        if (id === 'tone') set(tone, v);
        else if (id === 'turns') set(turns, v);
        else if (id === 'damping') set(damp, v);
      },
      panic() {
        for (const s of spr) { s.xh.fill(0); s.yh.fill(0); s.dl.clear(); s.back = s.lp = s.dc = s.dcIn = 0; s.inHp.reset(); s.outLp.reset(); }
      },
      wet(wet, input, off, frames) {
        started = true;
        for (let i = off; i < off + frames; i++) {
          const j = i * 2;
          const xl = input[j]!; const xr = input[j + 1]!;
          const tu = turns.next(); const to = tone.next(); const da = damp.next();
          if ((n++ & 15) === 0) {
            a = -(0.4 + 0.35 * tu);
            fb = 0.88 - 0.48 * da;
            const lpHz = 6500 * Math.pow(2200 / 6500, da);
            lpA = 1 - Math.exp((-2 * Math.PI * lpHz) / sr);
            const outHz = 1200 * Math.pow(8000 / 1200, to);
            spr[0]!.outLp.set(outHz, 0.25); spr[1]!.outLp.set(outHz, 0.25);
          }
          const dSec = 0.025 + 0.035 * tu;
          for (let c = 0; c < 2; c++) {
            const s = spr[c]!;
            const x = c === 0 ? xl * 0.8 + xr * 0.2 : xr * 0.8 + xl * 0.2;
            s.inHp.process(x);
            // loop: input + damped echo, through the dispersive chain, into the delay
            s.lp += (s.back - s.lp) * lpA;
            // DC blocker in the loop
            s.dc += (s.lp - s.dc) * dcA;
            let v = softclip(s.inHp.hp * 0.6 + (s.lp - s.dc) * fb);
            const xh = s.xh; const yh = s.yh; const ac = c === 0 ? a : a * 0.97;
            for (let st = 0, k = idx; st < STAGES; st++, k += K) {
              const xd = xh[k]!; const yd = yh[k]!;
              const y = ac * (v - yd) + xd;
              xh[k] = v; yh[k] = y; v = y;
            }
            s.dl.write(v);
            s.back = s.dl.read(dSec * s.len * sr);
            s.outLp.process(s.back);
            wet[j + c] = softclip(s.outLp.lp * 1.2);
          }
          if (++idx >= K) idx = 0;
        }
      },
    };
  },
});
