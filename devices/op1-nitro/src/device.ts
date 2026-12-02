import { Smoother, Svf, clamp, softclip, type ParamSpec } from '@wubl/device';
import { defineFx } from '@wubl/op1/module';

/**
 * nitro: a dual resonant "turbo" filter, a lowpass and a highpass in series
 * with an envelope follower on both cutoffs.
 * LOWS     (Q, "frequency", lows gauge) the lowpass cutoff, 60 Hz .. 18 kHz.
 * FOLLOW   (W, "filter follow") how far the input's envelope throws the filters
 *          open: the lowpass up (up to +5 octaves) and the highpass down (up to
 *          -3 octaves), so hits open the band and it closes again behind them.
 * FEEDBACK (E) resonance of both filters, into a soft-clipped "turbo" drive
 *          that grows with it (level compensated).
 * HIGHS    (R, "frequency", highs gauge) the highpass cutoff, 20 Hz .. 8 kHz.
 * Inferred (the guide only names the encoders): LP/HP topology and its order,
 * the follower's direction and ranges, the drive that comes with feedback.
 * The OP-1 page has no mix; wubl adds MIX on a second page.
 */
export const params: readonly ParamSpec[] = [
  { id: 'lows', name: 'LOWS', min: 0, max: 99, default: 62, step: 1 },
  { id: 'follow', name: 'FOLLOW', min: 0, max: 99, default: 45, step: 1 },
  { id: 'feedback', name: 'FEEDBACK', min: 0, max: 99, default: 50, step: 1 },
  { id: 'highs', name: 'HIGHS', min: 0, max: 99, default: 12, step: 1 },
];
export const T1 = ['lows', 'follow', 'feedback', 'highs'] as const;

export const definition = defineFx({
  name: 'nitro',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  create(sr) {
    const lpL = new Svf(sr); const lpR = new Svf(sr);
    const hpL = new Svf(sr); const hpR = new Svf(sr);
    // smoothed in "octaves" space so a turn glides without zipper noise
    const lows = new Smoother(0.62, 30, sr);
    const highs = new Smoother(0.12, 30, sr);
    const fb = new Smoother(0.5, 30, sr);
    let follow = 0.45;
    let fol = 0; let env = 0; let n = 0; let started = false;
    const atk = 1 - Math.exp(-1 / (0.003 * sr)); const rel = 1 - Math.exp(-1 / (0.15 * sr));
    const envA = 1 - Math.exp(-1 / (0.004 * sr));
    const nyq = sr * 0.45;
    let drive = 1; let makeup = 1;
    const set = (v: number, s: Smoother): void => { const u = clamp(v / 99, 0, 1); s.target = u; if (!started) s.value = u; };
    return {
      param(id, v) {
        if (id === 'lows') set(v, lows);
        else if (id === 'highs') set(v, highs);
        else if (id === 'feedback') set(v, fb);
        else if (id === 'follow') follow = clamp(v / 99, 0, 1);
      },
      panic() { lpL.reset(); lpR.reset(); hpL.reset(); hpR.reset(); fol = env = 0; },
      wet(wet, input, off, frames) {
        started = true;
        for (let i = off; i < off + frames; i++) {
          const j = i * 2;
          const xl = input[j]!; const xr = input[j + 1]!;
          const a = Math.max(Math.abs(xl), Math.abs(xr));
          fol += (a - fol) * (a > fol ? atk : rel);
          const lo = lows.next(); const hi = highs.next(); const f = fb.next();
          if ((n++ & 7) === 0) {
            env += (Math.min(1, fol * 2.5) * follow - env) * Math.min(1, envA * 8);
            const res = f * 0.97;
            const lpHz = Math.min(nyq, 60 * Math.pow(300, lo) * Math.pow(2, env * 5));
            const hpHz = Math.max(10, 20 * Math.pow(400, hi) * Math.pow(2, -env * 3));
            lpL.set(lpHz, res); lpR.set(lpHz, res);
            hpL.set(hpHz, res * 0.85); hpR.set(hpHz, res * 0.85);
            drive = 1 + f * f * 3;
            makeup = 1 / (1 + f * 1.6);
          }
          lpL.process(xl); hpL.process(lpL.lp);
          lpR.process(xr); hpR.process(lpR.lp);
          wet[j] = softclip(hpL.hp * drive) * makeup;
          wet[j + 1] = softclip(hpR.hp * drive) * makeup;
        }
      },
    };
  },
});
