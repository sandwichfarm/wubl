import { Biquad, clamp, compressorGain, Crossover, dbToGain, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/**
 * fx-comp: a clean feed-forward compressor, single-band or three-band.
 *
 * Detector: a peak follower on |x| (instant attack, RELEASE fall) per channel,
 * stereo-linked by LINK (100 % = both channels get the louder side's gain, so
 * the image never shifts). Its level goes through the SDK's `compressorGain`
 * static curve (THRESH, RATIO, a soft KNEE in dB); the gain change then moves
 * towards more reduction at the ATTACK rate and follows the detector back up,
 * plus MAKEUP. Peak-calibrated: a steady sine at THRESH + x dB comes out at
 * THRESH + x/RATIO. AUTO adds half the reduction a 0 dBFS signal would get,
 * a rough loudness match.
 *
 * MODE MULTI splits the input with Linkwitz–Riley crossovers at X LOW and
 * X HIGH (the bands sum back flat) and compresses each band on its own, with
 * the same settings and a per-band threshold offset (LOW, MID, HIGH). Switching
 * MODE crossfades over 20 ms.
 *
 * MIX blends with the dry signal for parallel compression. MIX = 0 passes the
 * input through unchanged; above that the dry part is phase-matched to the
 * split in MULTI (faded in over the first 5 % of MIX) so a partial mix does not
 * comb at the crossovers.
 */

const db = (id: string, name: string, min: number, max: number, def: number): ParamSpec => ({ id, name, min, max, default: def, unit: 'dB', step: 0.1 });

export const params: readonly ParamSpec[] = [
  db('thresh', 'THRESH', -60, 0, -18),
  { id: 'ratio', name: 'RATIO', min: 1, max: 20, default: 4, curve: 'exp', step: 0.01, unit: ':1' },
  db('knee', 'KNEE', 0, 24, 6),
  { id: 'attack', name: 'ATTACK', min: 0.1, max: 200, default: 10, curve: 'exp', unit: 'ms', step: 0.1 },
  { id: 'release', name: 'RELEASE', min: 10, max: 2000, default: 150, curve: 'exp', unit: 'ms' },
  db('makeup', 'MAKEUP', 0, 24, 0),
  { id: 'auto', name: 'AUTO', min: 0, max: 1, default: 0, step: 1, options: ['OFF', 'ON'] },
  { id: 'mix', name: 'MIX', min: 0, max: 100, default: 100, unit: '%' },
  { id: 'link', name: 'LINK', min: 0, max: 100, default: 100, unit: '%' },
  { id: 'mode', name: 'MODE', min: 0, max: 1, default: 0, step: 1, options: ['SINGLE', 'MULTI'] },
  { id: 'xlo', name: 'X LOW', min: 40, max: 1000, default: 200, curve: 'exp', unit: 'Hz' },
  { id: 'xhi', name: 'X HIGH', min: 1000, max: 12000, default: 3000, curve: 'exp', unit: 'Hz' },
  db('low', 'LOW', -24, 24, 0),
  db('mid', 'MID', -24, 24, 0),
  db('high', 'HIGH', -24, 24, 0),
];

/** Display only: gain reduction now, dB (≤ 0), for the whole signal (single) and per band (multi). */
export const meters = { gr: 0, bands: [0, 0, 0] };

/** Linear ramp to a target over a fixed time, exact on arrival. */
class Ramp {
  value: number; target: number;
  private inc = 0; private left = 0; private readonly n: number;
  constructor(v: number, ms: number, sr: number) { this.value = this.target = v; this.n = Math.max(1, Math.round((ms / 1000) * sr)); }
  set(t: number, snap: boolean): void {
    this.target = t;
    if (snap) { this.value = t; this.left = 0; return; }
    this.left = this.n; this.inc = (t - this.value) / this.n;
  }
  next(): number {
    if (this.left > 0) this.value = --this.left === 0 ? this.target : this.value + this.inc;
    return this.value;
  }
}

/** One compressor channel pair: peak detectors per channel, linked, static curve, gain out. */
class Comp {
  envL = 0; envR = 0; gr = 0; cl = 0; cr = 0;
  /** Gain (linear) for each channel after the last `run`. */
  gl = 1; gr2 = 1;
  run(xl: number, xr: number, aAtk: number, aRel: number, link: number, thresh: number, ratio: number, knee: number): void {
    const al = xl < 0 ? -xl : xl; const ar = xr < 0 ? -xr : xr;
    this.envL = al > this.envL ? al : this.envL + (al - this.envL) * aRel;
    this.envR = ar > this.envR ? ar : this.envR + (ar - this.envR) * aRel;
    const m = this.envL > this.envR ? this.envL : this.envR;
    const dl = m * link + this.envL * (1 - link); const dr = m * link + this.envR * (1 - link);
    const tl = compressorGain(20 * Math.log10(dl + 1e-12), thresh, ratio, knee);
    const tr = link === 1 ? tl : compressorGain(20 * Math.log10(dr + 1e-12), thresh, ratio, knee);
    // More reduction: at the ATTACK rate. Less: at once (the detector already falls at the RELEASE rate).
    this.cl = tl < this.cl ? this.cl + (tl - this.cl) * aAtk : tl;
    this.cr = tr < this.cr ? this.cr + (tr - this.cr) * aAtk : tr;
    const cl = this.cl; const cr = this.cr;
    this.gl = cl === 0 ? 1 : Math.pow(10, cl / 20);
    this.gr2 = cr === cl ? this.gl : cr === 0 ? 1 : Math.pow(10, cr / 20);
    this.gr = cl < cr ? cl : cr;
  }
  reset(): void { this.envL = this.envR = 0; this.gl = this.gr2 = 1; this.gr = this.cl = this.cr = 0; }
}

/** Safety ceiling on the processed output: linear up to ±2, then a soft shoulder that never reaches the studio's ±4 limit. */
const guard = (x: number): number => {
  const a = x < 0 ? -x : x;
  if (a <= 2) return x;
  const y = 2 + 2 * Math.tanh((a - 2) / 2);
  return x < 0 ? -y : y;
};

export const definition: DeviceDefinition = {
  name: 'fx-comp',
  role: 'effect',
  color: '#1FD18A',
  params,
  pages: [
    { name: 'COMP', params: ['thresh', 'ratio', 'attack', 'release'] },
    { name: 'GAIN', params: ['knee', 'makeup', 'auto', 'mix'] },
    { name: 'BANDS', params: ['mode', 'low', 'mid', 'high'] },
    { name: 'SPLIT', params: ['xlo', 'xhi', 'link'] },
  ],
  create({ sampleRate: sr }) {
    const xl1 = new Crossover(sr, 200); const xr1 = new Crossover(sr, 200);
    const xl2 = new Crossover(sr, 3000); const xr2 = new Crossover(sr, 3000);
    // The low band goes through the upper crossover's allpass (LR4 lp + hp), so all three bands share its phase.
    const apL = new Biquad(sr, 'allpass', 3000, Math.SQRT1_2); const apR = new Biquad(sr, 'allpass', 3000, Math.SQRT1_2);
    const single = new Comp(); const band = [new Comp(), new Comp(), new Comp()];
    const v: Record<string, number> = Object.fromEntries(params.map((p) => [p.id, p.default]));
    const thresh = new Ramp(-18, 20, sr); const ratio = new Ramp(4, 20, sr); const knee = new Ramp(6, 20, sr);
    const makeup = new Ramp(1, 20, sr); const mix = new Ramp(1, 20, sr); const link = new Ramp(1, 20, sr);
    const mode = new Ramp(0, 20, sr);
    const off = [new Ramp(0, 20, sr), new Ramp(0, 20, sr), new Ramp(0, 20, sr)];
    let aAtk = 0; let aRel = 0; let started = false;
    const retime = (): void => {
      aAtk = 1 - Math.exp(-1 / ((clamp(v.attack!, 0.1, 200) / 1000) * sr));
      aRel = 1 - Math.exp(-1 / ((clamp(v.release!, 10, 2000) / 1000) * sr));
    };
    const remake = (): void => {
      const auto = v.auto! >= 0.5 ? -compressorGain(0, v.thresh!, v.ratio!, v.knee!) / 2 : 0;
      makeup.set(dbToGain(clamp(v.makeup!, 0, 24) + auto), !started);
    };
    const resplit = (): void => {
      const lo = clamp(v.xlo!, 40, 1000); const hi = Math.max(lo * 2, clamp(v.xhi!, 1000, 12000));
      xl1.set(lo); xr1.set(lo); xl2.set(hi); xr2.set(hi); apL.set('allpass', hi, Math.SQRT1_2); apR.set('allpass', hi, Math.SQRT1_2);
    };
    retime(); remake(); resplit();
    let grMin = 0; const bandMin = [0, 0, 0];

    return {
      param(id, x) {
        if (!(id in v)) return;
        v[id] = x;
        switch (id) {
          case 'thresh': thresh.set(clamp(x, -60, 0), !started); remake(); break;
          case 'ratio': ratio.set(clamp(x, 1, 20), !started); remake(); break;
          case 'knee': knee.set(clamp(x, 0, 24), !started); remake(); break;
          case 'attack': case 'release': retime(); break;
          case 'makeup': case 'auto': remake(); break;
          case 'mix': mix.set(clamp(x, 0, 100) / 100, !started); break;
          case 'link': link.set(clamp(x, 0, 100) / 100, !started); break;
          case 'mode': mode.set(x >= 0.5 ? 1 : 0, !started); break;
          case 'xlo': case 'xhi': resplit(); break;
          case 'low': off[0]!.set(clamp(x, -24, 24), !started); break;
          case 'mid': off[1]!.set(clamp(x, -24, 24), !started); break;
          case 'high': off[2]!.set(clamp(x, -24, 24), !started); break;
        }
      },
      panic() {
        single.reset(); for (const b of band) b.reset();
        for (const c of [xl1, xr1, xl2, xr2]) c.reset(); apL.reset(); apR.reset();
      },
      render(out, o, frames, ctx) {
        started = true;
        const inp = ctx.input;
        for (let i = 0; i < frames; i++) {
          const j = (o + i) * 2;
          const xl = inp ? inp[j]! : 0; const xr = inp ? inp[j + 1]! : 0;
          const th = thresh.next(); const ra = ratio.next(); const kn = knee.next(); const mk = makeup.next();
          const mx = mix.next(); const lk = link.next(); const md = mode.next();
          const o0 = off[0]!.next(); const o1 = off[1]!.next(); const o2 = off[2]!.next();
          let wl = 0; let wr = 0; let dl = xl; let dr = xr;
          // Both paths always run (cheap), so switching MODE starts from warm detectors and filters.
          single.run(xl, xr, aAtk, aRel, lk, th, ra, kn);
          if (md < 1) {
            wl = xl * single.gl * (1 - md); wr = xr * single.gr2 * (1 - md);
            if (single.gr < grMin) grMin = single.gr;
          }
          {
            xl1.process(xl); xr1.process(xr); xl2.process(xl1.high); xr2.process(xr1.high);
            const lL = apL.process(xl1.low); const lR = apR.process(xr1.low);
            const mL = xl2.low; const mR = xr2.low; const hL = xl2.high; const hR = xr2.high;
            const b0 = band[0]!; const b1 = band[1]!; const b2 = band[2]!;
            b0.run(lL, lR, aAtk, aRel, lk, th + o0, ra, kn);
            b1.run(mL, mR, aAtk, aRel, lk, th + o1, ra, kn);
            b2.run(hL, hR, aAtk, aRel, lk, th + o2, ra, kn);
            if (md > 0) {
              wl += (lL * b0.gl + mL * b1.gl + hL * b2.gl) * md; wr += (lR * b0.gr2 + mR * b1.gr2 + hR * b2.gr2) * md;
              // Dry, phase-matched to the split in MULTI.
              dl = xl + md * (lL + mL + hL - xl); dr = xr + md * (lR + mR + hR - xr);
              if (b0.gr < bandMin[0]!) bandMin[0] = b0.gr; if (b1.gr < bandMin[1]!) bandMin[1] = b1.gr; if (b2.gr < bandMin[2]!) bandMin[2] = b2.gr;
            }
          }
          if (mx === 0 && mix.target === 0) { out[j] = xl; out[j + 1] = xr; continue; }
          const k = mx >= 0.05 ? 1 : mx / 0.05;
          const pl = xl + k * (dl - xl); const pr = xr + k * (dr - xr);
          out[j] = guard(pl + mx * (wl * mk - pl)); out[j + 1] = guard(pr + mx * (wr * mk - pr));
        }
        meters.gr = grMin; grMin = 0;
        for (let b = 0; b < 3; b++) { meters.bands[b] = bandMin[b]!; bandMin[b] = 0; }
      },
    };
  },
};
