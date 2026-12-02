import { DelayLine, clamp, softclip, type ParamSpec } from '@wubl/device';
import { defineFx } from '@wubl/op1/module';

/**
 * delay: a solid-state delay with a gently darkening, softly saturating loop.
 * RANGE     echo time, 10 ms .. 1 s (exponential; the screen shows it in ms).
 * SPEED     wow: the rate of a slow modulation of the echo time, 0.1 .. 8 Hz.
 *           0 holds the time still. The pitch wobble grows with it, ±0.3 % .. ±1.5 %
 *           (depth capped at 3 ms), and L/R are 90 degrees apart, so it widens as well as wobbles.
 * FEEDBACK  how much echo goes round again, 0 .. 0.98 (soft-clipped, low/high cut in the loop).
 * LEVEL     the page's own mix (dry ↔ echo), owned by the wubl wrapper.
 * Inferred: the guide gives only the labels. SPEED as a modulation rate (not a time
 * multiplier) is our choice, so that RANGE's ms readout stays true. RANGE changes
 * glide (~100 ms one-pole), so turning it bends the echoes like the original.
 */
export const params: readonly ParamSpec[] = [
  { id: 'range', name: 'RANGE', min: 10, max: 1000, default: 250, step: 1, curve: 'exp', unit: 'ms' },
  { id: 'speed', name: 'SPEED', min: 0, max: 99, default: 20, step: 1 },
  { id: 'feedback', name: 'FEEDBACK', min: 0, max: 99, default: 45, step: 1 },
  { id: 'level', name: 'LEVEL', min: 0, max: 99, default: 40, step: 1 },
];
export const T1 = ['range', 'speed', 'feedback', 'level'] as const;

const MAX_MS = 1000;
const MOD_MS = 3;

export const definition = defineFx({
  name: 'delay',
  params,
  t1: T1,
  mix: 'level',
  surface: { w: 480, h: 240 },
  create(sr) {
    const len = Math.ceil(((MAX_MS + MOD_MS * 2) / 1000) * sr) + 8;
    const dl = new DelayLine(len); const dr = new DelayLine(len);
    let started = false;
    let tTarget = 0.25 * sr; let tNow = tTarget;
    let rate = 0; let depth = 0; let depthNow = 0;
    let fb = 0; let fbNow = 0;
    let ph = 0;
    let lpL = 0; let lpR = 0; let hpL = 0; let hpR = 0;
    const glide = 1 - Math.exp(-1 / (0.1 * sr));
    const fast = 1 - Math.exp(-1 / (0.02 * sr));
    const lpA = 1 - Math.exp((-2 * Math.PI * 6000) / sr);
    const hpA = 1 - Math.exp((-2 * Math.PI * 60) / sr);
    return {
      param(id, v) {
        if (id === 'range') tTarget = clamp(v, 10, MAX_MS) / 1000 * sr;
        else if (id === 'speed') {
          const u = clamp(v / 99, 0, 1);
          rate = 0.1 * Math.pow(80, u);
          // pitch wobble ±0.3 % .. ±1.5 % (depth·2πf = dev·sr), capped at MOD_MS; faded in from 0
          const dev = 0.003 + 0.012 * u;
          depth = Math.min((MOD_MS / 1000) * sr, (dev * sr) / (2 * Math.PI * rate)) * Math.min(1, v / 5);
        } else if (id === 'feedback') fb = 0.98 * clamp(v / 99, 0, 1);
        if (!started) { tNow = tTarget; depthNow = depth; fbNow = fb; }
      },
      panic() { dl.clear(); dr.clear(); lpL = lpR = hpL = hpR = 0; },
      wet(wet, input, off, frames) {
        started = true;
        const dph = rate / sr;
        for (let i = off; i < off + frames; i++) {
          const j = i * 2;
          tNow += (tTarget - tNow) * glide;
          depthNow += (depth - depthNow) * fast; if (Math.abs(depth - depthNow) < 1e-9) depthNow = depth;
          fbNow += (fb - fbNow) * fast; if (Math.abs(fb - fbNow) < 1e-9) fbNow = fb;
          ph += dph; if (ph >= 1) ph -= 1;
          const a = 2 * Math.PI * ph;
          const base = tNow + depthNow;
          const el = dl.read(base + depthNow * Math.sin(a));
          const er = dr.read(base + depthNow * Math.cos(a));
          // the loop: a little darker and without rumble each time round
          lpL += (el - lpL) * lpA; lpR += (er - lpR) * lpA;
          hpL += (lpL - hpL) * hpA; hpR += (lpR - hpR) * hpA;
          let wl = softclip(input[j]! + fbNow * (lpL - hpL));
          let wr = softclip(input[j + 1]! + fbNow * (lpR - hpR));
          if (wl < 1e-20 && wl > -1e-20) { wl = 0; if (lpL < 1e-20 && lpL > -1e-20) lpL = hpL = 0; }
          if (wr < 1e-20 && wr > -1e-20) { wr = 0; if (lpR < 1e-20 && lpR > -1e-20) lpR = hpR = 0; }
          dl.write(wl); dr.write(wr);
          wet[j] = el; wet[j + 1] = er;
        }
      },
    };
  },
});
