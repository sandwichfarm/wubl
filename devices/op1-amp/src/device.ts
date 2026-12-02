import { Smoother, Svf, clamp, softclip, type ParamSpec } from '@wubl/device';
import { defineFx } from '@wubl/op1/module';

/**
 * amp: a guitar combo amp (OP-1 Field's amp engine). The Field plays it on the
 * live input; wubl has no live input, so here it processes the track's audio.
 * Chain: compressor → preamp drive → tone stack → cabinet → volume.
 * VOLUME   (Q) the amp's output level, 0 .. about +6 dB (squared taper), soft-limited.
 * COMP     (W) feed-forward compressor ahead of the preamp: threshold -6 .. -36 dB,
 *          ratio 1:1 .. 10:1, 5 ms attack, 120 ms release, half the reduction
 *          made back up. 0 bypasses it.
 * TONE     (E) a tilt stack pivoting near 700 Hz: dark (lows +3.5 dB, highs -6 dB)
 *          through flat to bright (lows -6 dB, highs +4.6 dB).
 * OVERDRIVE(R) preamp gain 0 .. +36 dB into an asymmetric soft clipper (the
 *          asymmetry adds even harmonics, like a tube), level compensated.
 * The cabinet is fixed: 80 Hz highpass with a little thump, 24 dB/oct rolloff
 * from about 4.5 kHz. Inferred: every range, the order of the stages, the cab.
 * The OP-1 page has no mix; wubl adds MIX on a second page.
 */
export const params: readonly ParamSpec[] = [
  { id: 'volume', name: 'VOLUME', min: 0, max: 99, default: 60, step: 1 },
  { id: 'comp', name: 'COMP', min: 0, max: 99, default: 30, step: 1 },
  { id: 'tone', name: 'TONE', min: 0, max: 99, default: 50, step: 1 },
  { id: 'drive', name: 'DRIVE', min: 0, max: 99, default: 35, step: 1 },
];
export const T1 = ['volume', 'comp', 'tone', 'drive'] as const;

export const definition = defineFx({
  name: 'amp',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  create(sr) {
    const mk = (hz: number, res: number): Svf => { const f = new Svf(sr); f.set(hz, res); return f; };
    const pre = [mk(90, 0.1), mk(90, 0.1)];
    const stack = [mk(700, 0.1), mk(700, 0.1)];
    const cabHp = [mk(80, 0.45), mk(80, 0.45)];
    const cabLp1 = [mk(4500, 0.35), mk(4500, 0.35)];
    const cabLp2 = [mk(5200, 0.2), mk(5200, 0.2)];
    const vol = new Smoother(0.6, 20, sr);
    const tone = new Smoother(0.5, 20, sr);
    const drive = new Smoother(0.35, 20, sr);
    let comp = 0.3; let started = false;
    let env = 0; let gain = 1; let target = 1; let n = 0;
    const atk = 1 - Math.exp(-1 / (0.005 * sr)); const rel = 1 - Math.exp(-1 / (0.12 * sr));
    const gA = 1 - Math.exp(-1 / (0.002 * sr));
    const set = (s: Smoother, v: number): void => { const u = clamp(v / 99, 0, 1); s.target = u; if (!started) s.value = u; };
    return {
      param(id, v) {
        if (id === 'volume') set(vol, v);
        else if (id === 'tone') set(tone, v);
        else if (id === 'drive') set(drive, v);
        else if (id === 'comp') comp = clamp(v / 99, 0, 1);
      },
      panic() {
        for (const f of [...pre, ...stack, ...cabHp, ...cabLp1, ...cabLp2]) f.reset();
        env = 0; gain = target = 1;
      },
      wet(wet, input, off, frames) {
        started = true;
        const thrDb = -6 - 30 * comp; const slope = 1 - 1 / (1 + 9 * comp);
        const makeupDb = -thrDb * slope * 0.5;
        for (let i = off; i < off + frames; i++) {
          const j = i * 2;
          const xl = input[j]!; const xr = input[j + 1]!;
          // compressor detector (peak, stereo-linked); the gain is recomputed every 4 samples
          const a = Math.max(Math.abs(xl), Math.abs(xr));
          env += (a - env) * (a > env ? atk : rel);
          if ((n++ & 3) === 0) {
            if (comp <= 0) target = 1;
            else {
              const lvlDb = 20 * Math.log10(env > 1e-6 ? env : 1e-6);
              const over = lvlDb - thrDb;
              target = Math.pow(10, ((over > 0 ? -over * slope : 0) + makeupDb) / 20);
            }
          }
          gain += (target - gain) * gA;
          const v = vol.next(); const t = tone.next(); const d = drive.next();
          const g = Math.pow(10, (d * 36) / 20);
          const bias = 0.25 * d;
          const dc = softclip(bias);
          const comp2 = 1 / (1 + d * 1.5);
          const lo = 1.5 - t; const hi = 0.5 + 1.2 * t;
          const out = v * v * 2;
          for (let c = 0; c < 2; c++) {
            const x = (c === 0 ? xl : xr) * gain;
            const p = pre[c]!; p.process(x);
            let y = (softclip(p.hp * g + bias) - dc) * comp2;
            const s = stack[c]!; s.process(y);
            y = s.lp * lo + (y - s.lp) * hi;
            const h = cabHp[c]!; h.process(y);
            const l1 = cabLp1[c]!; l1.process(h.hp);
            const l2 = cabLp2[c]!; l2.process(l1.lp);
            wet[j + c] = softclip(l2.lp * out);
          }
        }
      },
    };
  },
});
