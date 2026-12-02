import { Noise, Svf, clamp, type ParamSpec } from '@wubl/device';
import { defineSynth, type VoiceCore } from '@wubl/op1/module';

/**
 * dimension: a classic one-oscillator synth voice, built twice (left and
 * right) so it can be pulled apart in stereo, into a resonant lowpass.
 *   Q WAVEFORM  the list on screen, top to bottom: NOISE (white), PULSE (25%),
 *               SQUARE, SAW, SAW+SUB (a square one octave down under the saw),
 *               NOISE 2 (a burst of noise looped once per note period, so it
 *               has a pitch: buzzy, metallic).
 *   W STEREO    stereo modulation: the left and right oscillators detune
 *               against each other and drift with a slow LFO, and the left and
 *               right filters sweep in opposite directions across the shown
 *               cutoff range. 0 is mono.
 *   E CUTOFF    filter cutoff. The screen shows the range "lo — hi" the
 *               filters sweep in (lo = 20 Hz · 1000^E, hi = 3.27 · lo); at
 *               STEREO 0 both sit at its geometric middle.
 *   R RES       filter resonance, up to the edge of self-oscillation.
 * The guide gives only the labels (waveform, modulation, filter cutoff
 * frequency, filter resonance) and the screen; what the bottom NOISE is, and
 * exactly how "modulation" spreads the stereo image, are inferred.
 */
export const WAVES = ['NOISE', 'PULSE', 'SQUARE', 'SAW', 'SAW+SUB', 'NOISE 2'] as const;
export const params: readonly ParamSpec[] = [
  { id: 'wave', name: 'WAVEFORM', min: 0, max: 5, default: 3, step: 1, options: WAVES },
  { id: 'stereo', name: 'STEREO', min: 0, max: 99, default: 48, step: 1 },
  { id: 'cutoff', name: 'CUTOFF', min: 0, max: 99, default: 48, step: 1 },
  { id: 'res', name: 'RES', min: 0, max: 99, default: 30, step: 1 },
];
export const T1 = ['wave', 'stereo', 'cutoff', 'res'] as const;

/** The screen's cutoff range: lo = 20 · 1000^u, hi = 3.27 · lo. */
export const rangeLo = (u: number): number => 20 * Math.pow(1000, u);
const SPAN = Math.sqrt(3.27);

function blep(t: number, dt: number): number {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
  return 0;
}
const saw = (t: number, dt: number): number => 2 * t - 1 - blep(t, dt);
/** Pulse of width w (high for t < w). */
function pulse(t: number, dt: number, w: number): number {
  let u = t + 1 - w; if (u >= 1) u -= 1;
  return (t < w ? 1 : -1) + blep(t, dt) - blep(u, dt);
}

/** One cycle of fixed noise for NOISE 2. */
const LOOP_N = 48;
const LOOP = new Float32Array(LOOP_N);
{ const n = new Noise(0x5eed1234); for (let i = 0; i < LOOP_N; i++) LOOP[i] = n.next(); }

const CTRL = 8; // control-rate period (samples) for the LFO and filter coefficients

export const definition = defineSynth({
  name: 'dimension',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  gain: 0.3,
  create(sr) {
    const p = { wave: 3, st: 0.48, fc: rangeLo(0.48) * SPAN, res: 0.3 };
    const lfoInc = (0.45 * CTRL) / sr;
    class Voice implements VoiceCore {
      readonly fl = new Svf(sr); readonly fr = new Svf(sr);
      readonly nl: Noise; readonly nr: Noise;
      pl = 0.1; pr = 0.1; sub = 0.1; lfo = 0; k = 0; first = true;
      cut = p.fc; ml = 1; mr = 1; cl = 1; cr = 1;
      constructor(i: number) { this.nl = new Noise(0x1234567 + i * 7919); this.nr = new Noise(0x7654321 + i * 104729); this.lfo = i * 0.17; }
      start(_vel: number, _hz: number, retrig: boolean): void {
        if (!retrig) return;
        // start off every waveform's edge (PULSE falls at 0.25, SQUARE at 0.5)
        this.pl = 0.1; this.pr = 0.1; this.sub = 0.1; this.k = 0; this.first = true;
        this.cut = p.fc;
        this.fl.reset(); this.fr.reset();
      }
      private osc(t: number, dt: number): number {
        switch (p.wave) {
          case 1: return pulse(t, dt, 0.25);
          case 2: return pulse(t, dt, 0.5);
          case 3: return saw(t, dt);
          case 4: return 0.75 * saw(t, dt) + 0.55 * pulse(this.sub, dt * 0.5, 0.5);
          default: return LOOP[(t * LOOP_N) | 0]!;
        }
      }
      tick(hz: number, o: Float32Array): void {
        const st = p.st;
        if (this.k-- <= 0) {
          this.k = CTRL - 1;
          this.lfo += lfoInc; if (this.lfo >= 1) this.lfo -= 1;
          const s1 = Math.sin(2 * Math.PI * this.lfo);
          const s2 = Math.sin(2 * Math.PI * (this.lfo * 0.7 + 0.25));
          // pitch: a static split plus a slow drift, mirrored left/right
          const d = st * (0.004 + 0.005 * s1);
          this.ml = 1 + d; this.mr = 1 - d;
          // filters: opposite sweeps across the shown range
          this.cut += (p.fc - this.cut) * 0.25;
          const sw = Math.pow(SPAN, st * (0.4 + 0.6 * s2));
          const nyq = sr * 0.45;
          this.fl.set(Math.min(nyq, this.cut * sw), p.res);
          this.fr.set(Math.min(nyq, this.cut / sw), p.res);
        }
        const dl = (hz * this.ml) / sr; const dr = (hz * this.mr) / sr;
        let l: number; let r: number;
        if (p.wave === 0) {
          // white noise: mono at STEREO 0, two independent noises at 99
          const a = this.nl.next(); const b = this.nr.next();
          l = a; r = (a * (1 - st) + b * st) / Math.sqrt((1 - st) * (1 - st) + st * st);
        } else { l = this.osc(this.pl, dl); r = this.osc(this.pr, dr); }
        this.pl += dl; if (this.pl >= 1) this.pl -= 1;
        this.pr += dr; if (this.pr >= 1) this.pr -= 1;
        this.sub += dl * 0.5; if (this.sub >= 1) this.sub -= 1;
        if (this.first) { this.first = false; if (l === 0) l = 1e-3; if (r === 0) r = 1e-3; }
        this.fl.process(l); this.fr.process(r);
        const comp = 1 - p.res * 0.45; // resonance makes the lowpass louder near cutoff
        o[0] = this.fl.lp * comp; o[1] = this.fr.lp * comp;
      }
    }
    let vi = 0;
    return {
      param(id, v) {
        if (id === 'wave') p.wave = clamp(Math.round(v), 0, 5);
        else if (id === 'stereo') p.st = clamp(v / 99, 0, 1);
        else if (id === 'cutoff') p.fc = rangeLo(clamp(v / 99, 0, 1)) * SPAN;
        else if (id === 'res') p.res = clamp(v / 99, 0, 1) * 0.97;
      },
      voice: () => new Voice(vi++),
    };
  },
});
