import { DelayLine, Noise, clamp, softclip, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/**
 * fx-tape: a tired cassette. Wow (slow pitch drift) and flutter (fast shimmer)
 * from a modulated delay, tape saturation, an AGE control that narrows the
 * band (lowpass falls, highpass rises), a sample-rate CRUSH and hiss.
 *
 * MIX = 0 passes the input through unchanged. The delay only runs as deep as
 * WOW and FLUTTER need, so with both at 0 the wet path is one sample late.
 */

/** Linear ramp that lands exactly on its target. */
class Ramp {
  value: number; target: number;
  private inc = 0; private left = 0; private readonly n: number;
  constructor(v: number, ms: number, sr: number) { this.value = this.target = v; this.n = Math.max(1, Math.round((ms / 1000) * sr)); }
  set(t: number, snap = false): void {
    this.target = t;
    if (snap) { this.value = t; this.left = 0; return; }
    this.left = this.n; this.inc = (t - this.value) / this.n;
  }
  next(): number {
    if (this.left > 0) this.value = --this.left === 0 ? this.target : this.value + this.inc;
    return this.value;
  }
}

const pct = (id: string, name: string, def: number): ParamSpec => ({ id, name, min: 0, max: 100, default: def, unit: '%' });
const TAU = 2 * Math.PI;
/** Deepest excursions, ms. */
const WOW_MS = 2.6;
const FLUTTER_MS = 0.12;

export const params: readonly ParamSpec[] = [
  pct('wow', 'WOW', 30),
  pct('flutter', 'FLUTTER', 20),
  pct('sat', 'SAT', 30),
  pct('age', 'AGE', 35),
  pct('hiss', 'HISS', 0),
  pct('crush', 'CRUSH', 0),
  pct('mix', 'MIX', 100),
];

function tapeState() {
  return {
    // Delay centre and the two wow phases plus the flutter phase.
    centre: 0, w1: 0.13, w2: 0.61, fl: 0.37,
    // Two lowpass stages and the highpass history, per channel.
    l1: 0, l2: 0, r1: 0, r2: 0, hl: 0, hr: 0, hxl: 0, hxr: 0,
    // The crush sample hold.
    hold: 0, hL: 0, hR: 0,
  };
}

export const definition: DeviceDefinition = {
  name: 'fx-tape',
  role: 'effect',
  color: '#C9A27A',
  params,
  pages: [
    { name: 'TAPE', params: ['wow', 'flutter', 'sat', 'age'] },
    { name: 'DIRT', params: ['hiss', 'crush', 'mix'] },
  ],
  create({ sampleRate: sr }) {
    const max = Math.ceil(((WOW_MS * 2 + FLUTTER_MS * 2 + 2) / 1000) * sr) + 8;
    const dl = new DelayLine(max); const dr = new DelayLine(max);
    const noise = new Noise(0x7a9e0001);
    const wow = new Ramp(0.3, 60, sr); const flut = new Ramp(0.2, 60, sr);
    const sat = new Ramp(0.3, 30, sr); const mix = new Ramp(1, 20, sr);
    let hiss = 0; let crush = 0;
    const state = tapeState();
    const centreA = 1 - Math.exp(-1 / (0.25 * sr));
    // LFOs: two incommensurate slow sines for wow, a fast one for flutter.
    const w1i = 0.47 / sr; const w2i = 0.83 / sr; const fli = 7.3 / sr;
    // Filters: one-pole lowpass ×2 (12 dB) and one-pole highpass.
    let lpA = 0; let hpA = 0;
    let started = false;
    const setAge = (a: number): void => {
      const lpHz = 18000 * Math.pow(2600 / 18000, a);
      const hpHz = 20 * Math.pow(180 / 20, a);
      lpA = 1 - Math.exp((-TAU * Math.min(lpHz, sr * 0.45)) / sr);
      hpA = Math.exp((-TAU * hpHz) / sr);
    };
    setAge(0.35);
    return {
      param(id, v) {
        const u = clamp(v, 0, 100) / 100;
        switch (id) {
          case 'wow': wow.set(u, !started); break;
          case 'flutter': flut.set(u, !started); break;
          case 'sat': sat.set(u, !started); break;
          case 'age': setAge(u); break;
          case 'hiss': hiss = u; break;
          case 'crush': crush = u; break;
          case 'mix': mix.set(u, !started); break;
        }
      },
      panic() {
        dl.clear(); dr.clear();
        state.l1 = state.l2 = state.r1 = state.r2 = state.hl = state.hr = state.hxl = state.hxr = 0;
        state.hold = state.hL = state.hR = 0;
      },
      render(out, off, frames, ctx) {
        if (!started) { started = true; state.centre = ((wow.value * WOW_MS + flut.value * FLUTTER_MS) / 1000) * sr + 1; }
        // Retain the sample-by-sample histories in locals and save them once per stretch.
        let { centre, w1, w2, fl, l1, l2, r1, r2, hl, hr, hxl, hxr, hold, hL, hR } = state;
        const inp = ctx.input;
        const msS = sr / 1000;
        const holdN = 1 + Math.round(crush * crush * 7); // up to 1/8 of the rate
        const hissG = hiss * hiss * 0.02;
        for (let i = 0; i < frames; i++) {
          const j = (off + i) * 2;
          const xl = inp ? inp[j]! : 0; const xr = inp ? inp[j + 1]! : 0;
          const m = mix.next(); const wd = wow.next(); const fd = flut.next(); const sd = sat.next();
          // Wow & flutter: a delay swinging around a centre deep enough for both.
          const need = (wd * WOW_MS + fd * FLUTTER_MS) * msS + 1;
          centre += (need - centre) * centreA;
          // Keep the phases running when both ramps reach zero so a later
          // automation event resumes at exactly the same point in each cycle.
          const mod = wd === 0 && fd === 0 ? 0
            : (Math.sin(TAU * w1) * 0.7 + Math.sin(TAU * w2) * 0.3) * wd * WOW_MS * msS
              + Math.sin(TAU * fl) * fd * FLUTTER_MS * msS;
          w1 += w1i; if (w1 >= 1) w1 -= 1; w2 += w2i; if (w2 >= 1) w2 -= 1; fl += fli; if (fl >= 1) fl -= 1;
          dl.write(xl); dr.write(xr);
          let d = centre + mod; if (d < 1) d = 1;
          let wl = dl.read(d); let wr = dr.read(d);
          // Saturation: a soft, slightly asymmetric curve, level kept.
          if (sd > 0) {
            const g = 1 + sd * 4; const mk = 1 / (1 + sd * 1.6);
            wl = softclip(wl * g + 0.08 * sd * wl * wl) * mk;
            wr = softclip(wr * g + 0.08 * sd * wr * wr) * mk;
          }
          // Hiss before the band filters, so AGE colours it too.
          if (hissG > 0) { const n = noise.next() * hissG; wl += n; wr += noise.next() * hissG; }
          // Age: 12 dB lowpass and a gentle highpass.
          l1 += (wl - l1) * lpA; l2 += (l1 - l2) * lpA;
          r1 += (wr - r1) * lpA; r2 += (r1 - r2) * lpA;
          hl = hpA * (hl + l2 - hxl); hxl = l2;
          hr = hpA * (hr + r2 - hxr); hxr = r2;
          let yl = hl; let yr = hr;
          if (holdN > 1) {
            if (hold <= 0) { hL = yl; hR = yr; hold = holdN; }
            hold--; yl = hL; yr = hR;
          }
          out[j] = xl + m * (yl - xl);
          out[j + 1] = xr + m * (yr - xr);
        }
        state.centre = centre; state.w1 = w1; state.w2 = w2; state.fl = fl;
        state.l1 = l1; state.l2 = l2; state.r1 = r1; state.r2 = r2;
        state.hl = hl; state.hr = hr; state.hxl = hxl; state.hxr = hxr;
        state.hold = hold; state.hL = hL; state.hR = hR;
      },
    };
  },
};
