import { clamp, type ParamSpec } from '@wubl/device';
import { defineSynth, type VoiceCore } from '@wubl/op1/module';

/**
 * cluster: a cluster of up to six saw oscillators per voice, spread in pitch.
 * WAVES   how many oscillators sound (1..6, crossfading into the next one).
 * WAVE ENV how far the spread swells after the note starts (and how slowly).
 * SPREAD  the detune between oscillators, from unison to about a fifth.
 * UNITOR  pulls the cluster together: each saw is hard-synced to the first by
 *         this much and morphs toward a narrow pulse, so high values fuse it into one tone.
 */
export const params: readonly ParamSpec[] = [
  { id: 'waves', name: 'WAVES', min: 0, max: 99, default: 48, step: 1 },
  { id: 'wenv', name: 'WAVE ENV', min: 0, max: 99, default: 18, step: 1 },
  { id: 'spread', name: 'SPREAD', min: 0, max: 99, default: 40, step: 1 },
  { id: 'unitor', name: 'UNITOR', min: 0, max: 99, default: 30, step: 1 },
];
export const T1 = ['waves', 'wenv', 'spread', 'unitor'] as const;

/** Fixed offsets of the six oscillators across the spread, -1..1 (asymmetric so beats don't align). */
const OFFS = [0, -0.21, 0.37, -0.62, 0.81, -1];
const MAXN = 6;

export const definition = defineSynth({
  name: 'cluster',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  gain: 0.26,
  create(sr) {
    const p = { count: 3.4, wenv: 0.18, spread: 0.4, unitor: 0.3 };
    const ratios = new Float64Array(MAXN);
    class Voice implements VoiceCore {
      ph = new Float64Array(MAXN);
      t = 0; // samples since start, for WAVE ENV
      start(_vel: number, _hz: number, retrig: boolean): void {
        if (!retrig) return;
        this.t = 0;
        for (let i = 0; i < MAXN; i++) this.ph[i] = 0.25 + i * 0.137;
      }
      tick(hz: number, o: Float32Array): void {
        // spread in semitones, swelled by WAVE ENV over a time that grows with it
        const swellT = 0.05 + p.wenv * 2.5;
        const swell = 1 + p.wenv * 2 * (1 - Math.exp(-this.t / (swellT * sr)));
        this.t++;
        const semis = p.spread * p.spread * 7 * swell;
        const count = p.count;
        const sync = p.unitor;
        let l = 0; let r = 0;
        const base = hz / sr;
        let wrapped = false;
        for (let i = 0; i < MAXN; i++) {
          const w = clamp(count - i + 1, 0, 1);
          if (w <= 0) break;
          if (i === 0) ratios[0] = 1;
          else ratios[i] = 1 + (Math.pow(2, (OFFS[i]! * semis) / 12) - 1);
          const inc = base * ratios[i]!;
          let ph = this.ph[i]! + inc;
          if (ph >= 1) { ph -= 1; if (i === 0) wrapped = true; }
          // UNITOR: hard sync to oscillator 0, partially (reset toward 0 by `sync`)
          if (i > 0 && wrapped && sync > 0) ph -= ph * sync;
          this.ph[i] = ph;
          // saw with a polyBLEP step, morphing to a pulse as UNITOR rises
          let s = 2 * ph - 1;
          if (ph < inc) { const x = ph / inc; s -= x + x - x * x - 1; } else if (ph > 1 - inc) { const x = (ph - 1) / inc; s -= x * x + x + x + 1; }
          const q = ph < 0.5 - sync * 0.4 ? 1 : -1;
          const v = s + sync * 0.6 * (q - s);
          const pan = i === 0 ? 0 : OFFS[i]! * 0.6;
          l += v * w * (1 - pan); r += v * w * (1 + pan);
        }
        const norm = 1 / Math.sqrt(Math.max(1, count));
        o[0] = l * norm; o[1] = r * norm;
      }
    }
    return {
      param(id, v) {
        const u = clamp(v / 99, 0, 1);
        if (id === 'waves') p.count = 1 + u * 5;
        else if (id === 'wenv') p.wenv = u;
        else if (id === 'spread') p.spread = u;
        else if (id === 'unitor') p.unitor = u;
      },
      voice: () => new Voice(),
    };
  },
});
