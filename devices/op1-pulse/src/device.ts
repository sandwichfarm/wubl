import { Svf, clamp, softclip, type ParamSpec } from '@wubl/device';
import { defineSynth, type VoiceCore } from '@wubl/op1/module';

/**
 * pulse: a dual pulse-train oscillator. Each cycle fires two narrow pulses,
 * the second one lower (0.72 of the first, as drawn) and placed later in the
 * cycle by SECOND PULSE, so the gap between them sets the spectrum, the way
 * pulse width does on a single pulse. All four edges are band-limited (polyBLEP).
 * The OP-1 guide gives the four labels only; the mappings below follow the screen
 * and are otherwise inferred.
 *   Q FILTER   24 dB lowpass after the oscillator, 80 Hz .. 17 kHz plus a little
 *              key tracking (so it never swallows the note), a little resonant.
 *   W AMPL     amplitude: how hard the train drives a soft clipper, from quiet
 *              and clean to loud and squared off. Inferred (the screen raises the pulse).
 *   E TIME     second pulse: where it sits in the cycle, from right after the
 *              first pulse (one wide stepped pulse) to the far end (hollow, nasal).
 *   R MOD      modulation: the depth of an eight-step pattern (the screen's MOD
 *              row, about 7 steps a second) that moves the second pulse and the
 *              cutoff. Inferred.
 */
export const params: readonly ParamSpec[] = [
  { id: 'filter', name: 'FILTER', min: 0, max: 99, default: 62, step: 1 },
  { id: 'ampl', name: 'AMPL', min: 0, max: 99, default: 50, step: 1 },
  { id: 'time', name: 'TIME', min: 0, max: 99, default: 40, step: 1 },
  { id: 'mod', name: 'MOD', min: 0, max: 99, default: 20, step: 1 },
];
export const T1 = ['filter', 'ampl', 'time', 'mod'] as const;

/** The MOD pattern drawn on the screen. */
const PAT = [0.2, 0.55, 1, 0.7, 0.45, 0.1, 0.35, 0.8] as const;
const PW = 0.16; // width of each pulse, fraction of the cycle
const H2 = 0.72; // height of the second pulse
const CTRL = 16; // control-rate interval (samples)

function blep(t: number, dt: number): number {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
  return 0;
}
const wrap = (x: number): number => (x < 0 ? x + 1 : x >= 1 ? x - 1 : x);

export const definition = defineSynth({
  name: 'pulse',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  gain: 0.42,
  create(sr) {
    const tgt = { filter: 0.62, ampl: 0.5, time: 0.4, mod: 0.2 };
    const cur = { ...tgt };
    let first = true;
    const stepLen = Math.round(sr / 7);
    const dcR = 1 - (2 * Math.PI * 12) / sr;
    const modA = 1 - Math.exp(-CTRL / (0.012 * sr));

    class Voice implements VoiceCore {
      ph = 0; n = 0; step = 0; stepT = 0; mod = 0; x1 = 0; y1 = 0;
      readonly f1 = new Svf(sr);
      readonly f2 = new Svf(sr);
      start(_vel: number, _hz: number, retrig: boolean): void {
        if (!retrig) return;
        this.ph = PW * 0.5; this.n = 0; this.step = 0; this.stepT = 0;
        this.mod = PAT[0]! - 0.5; this.x1 = 0; this.y1 = 0;
        this.f1.reset(); this.f2.reset();
      }
      hz = 440;
      tick(hz: number, o: Float32Array): void {
        if (this.n-- <= 0) {
          this.hz = hz;
          this.n = CTRL - 1;
          this.stepT += CTRL;
          if (this.stepT >= stepLen) { this.stepT -= stepLen; this.step = (this.step + 1) & 7; }
          this.mod += (PAT[this.step]! - 0.5 - this.mod) * modA;
          const cut = (80 * Math.pow(210, cur.filter) + this.hz * 0.7) * Math.pow(2, this.mod * cur.mod * 4);
          this.f1.set(cut, 0.3); this.f2.set(cut, 0.3);
        }
        const dt = hz / sr;
        const pw = PW > 2 * dt ? PW : 2 * dt;
        // second pulse start: right after the first .. the end of the cycle, moved by MOD
        const span = 1 - 2 * pw - 0.02;
        let g = cur.time + this.mod * cur.mod * 0.6;
        g = g < 0 ? 0 : g > 1 ? 1 : g;
        g = pw + g * span;
        const ph = this.ph;
        let x = (ph < pw ? 1 : 0) + (ph >= g && ph < g + pw ? H2 : 0);
        x += 0.5 * blep(ph, dt) - 0.5 * blep(wrap(ph - pw), dt);
        x += 0.5 * H2 * (blep(wrap(ph - g), dt) - blep(wrap(ph - g - pw), dt));
        x = (x - pw * (1 + H2)) * 1.6;
        let n = ph + dt; if (n >= 1) n -= 1;
        this.ph = n;
        // two cascaded 2-pole lowpasses: 24 dB/oct
        this.f1.process(x); this.f2.process(this.f1.lp);
        const drive = 0.25 + 3.75 * cur.ampl * cur.ampl;
        const c = softclip(this.f2.lp * drive) * (0.5 + 0.5 * cur.ampl);
        // DC blocker: the train is one-sided, and the clipper shifts its mean
        const y = c - this.x1 + dcR * this.y1;
        this.x1 = c; this.y1 = y;
        o[0] = y; o[1] = y;
      }
    }
    return {
      param(id, v) {
        const u = clamp(v / 99, 0, 1);
        if (id in tgt) (tgt as Record<string, number>)[id] = u;
        if (first) Object.assign(cur, tgt);
      },
      span(frames) {
        first = false;
        const a = 1 - Math.exp(-frames / (0.01 * sr));
        cur.filter += (tgt.filter - cur.filter) * a;
        cur.ampl += (tgt.ampl - cur.ampl) * a;
        cur.time += (tgt.time - cur.time) * a;
        cur.mod += (tgt.mod - cur.mod) * a;
      },
      voice: () => new Voice(),
    };
  },
});
