import { Svf, clamp, type ParamSpec } from '@wubl/device';
import { defineSynth, type VoiceCore } from '@wubl/op1/module';

/**
 * dsynth: a dual-oscillator analog-style synth. Each oscillator has its own
 * wave and its own envelope; XFADE balances them, CROSS picks how oscillator 2
 * modulates oscillator 1, and a lowpass closes the chain. The SHIFT page is
 * oscillator 2 and the filter, as on the panel's lower row and FILTER knob.
 * The OP-1 guide gives the labels only; behaviour flagged "inferred" is ours.
 *   Q XFADE    env crossfader: the mix of osc 1 (with ENV 1) and osc 2 (with ENV 2).
 *   W WAVE 1   osc 1 waveform, morphing saw → square → sine (the panel slider's order).
 *   E ENV 1    osc 1 envelope, one knob as the panel marks it: SHORT decay at 0,
 *              LONG DECAY at the middle (about 4.5 s), then a slower and slower
 *              ATTACK (to about 2 s) with full sustain toward 99.
 *   R CROSS    cross modulation, the MODE dial 0..7 (the modes are inferred):
 *              0 off · 1 light FM · 2 medium FM · 3 deep FM · 4 ring mod ·
 *              5 AM · 6 hard sync (osc 1 swept up by ENV 2, reset at the note) ·
 *              7 deep FM plus ring. Modulation depth follows ENV 2, so osc 2's
 *              envelope shapes the modulation as well as its own level.
 *   ⇧Q FREQ 2  osc 2 frequency as a ratio to the note, 1/8 · 1/2 · 1/1 at the
 *              panel's marks, snapped to whole semitones between them.
 *   ⇧W WAVE 2  osc 2 waveform (saw → square → sine).
 *   ⇧E ENV 2   osc 2 envelope (same knob law as ENV 1).
 *   ⇧R FILTER  12 dB lowpass cutoff, about 50 Hz .. 18 kHz, with light key tracking.
 */
export const params: readonly ParamSpec[] = [
  { id: 'xfade', name: 'XFADE', min: 0, max: 99, default: 35, step: 1 },
  { id: 'wave', name: 'WAVE 1', min: 0, max: 99, default: 0, step: 1 },
  { id: 'env', name: 'ENV 1', min: 0, max: 99, default: 55, step: 1 },
  { id: 'cross', name: 'CROSS', min: 0, max: 7, default: 2, step: 1 },
  { id: 'freq', name: 'FREQ 2', min: 0, max: 99, default: 50, step: 1 },
  { id: 'wave2', name: 'WAVE 2', min: 0, max: 99, default: 99, step: 1 },
  { id: 'env2', name: 'ENV 2', min: 0, max: 99, default: 30, step: 1 },
  { id: 'filter', name: 'FILTER', min: 0, max: 99, default: 75, step: 1 },
];
export const T1 = ['xfade', 'wave', 'env', 'cross'] as const;
export const SHIFT = ['freq', 'wave2', 'env2', 'filter'] as const;

const TAU = Math.PI * 2;
const CTRL = 16;

function blep(t: number, dt: number): number {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
  return 0;
}

/** Saw → square → sine at phase t (0..1), shape w 0..1. Band-limited edges. */
function osc(t: number, dt: number, w: number): number {
  if (w >= 0.5) {
    const sq = (t < 0.5 ? 1 : -1) + blep(t, dt) - blep(t < 0.5 ? t + 0.5 : t - 0.5, dt);
    const k = (w - 0.5) * 2;
    return k <= 0 ? sq : sq + (Math.sin(TAU * t) - sq) * k;
  }
  const saw = 1 - 2 * t + blep(t, dt);
  const sq = (t < 0.5 ? 1 : -1) + blep(t, dt) - blep(t < 0.5 ? t + 0.5 : t - 0.5, dt);
  return saw + (sq - saw) * (w * 2);
}

/** One oscillator envelope from the panel's one-knob law. */
class EnvLaw {
  attack = false; inc = 1; dec = 0.999;
  set(u: number, sr: number): void {
    if (u <= 0.5) {
      this.attack = false;
      this.dec = Math.exp(-6.9 / (0.03 * Math.pow(150, u / 0.5) * sr));
    } else {
      this.attack = true;
      const k = (u - 0.5) / 0.5;
      this.inc = 1 / ((0.003 + 2 * k * k) * sr);
    }
  }
}

/** 0..1 → osc 2 ratio: 1/8 at 0, 1/2 at the middle, 1/1 at the top, snapped to semitones. */
function ratio(u: number): number {
  const oct = u <= 0.5 ? -3 + 4 * u : -1 + 2 * (u - 0.5);
  return Math.pow(2, Math.round(oct * 12) / 12);
}

export const definition = defineSynth({
  name: 'dsynth',
  params,
  t1: T1,
  shift: SHIFT,
  surface: { w: 480, h: 240 },
  gain: 0.5,
  create(sr) {
    const tgt = { xfade: 0.35, wave: 0, wave2: 1, filter: 0.75 };
    const cur = { ...tgt };
    let first = true;
    let cross = 2; let rat = 0.5;
    const dcR = 1 - (TAU * 12) / sr;
    const env1 = new EnvLaw(); const env2 = new EnvLaw();
    env1.set(0.55, sr); env2.set(0.3, sr);

    class Voice implements VoiceCore {
      ph1 = 0; ph2 = 0; master = 0; e1 = 1; e2 = 1; n = 0; m2 = 0; x1 = 0; y1 = 0;
      readonly f = new Svf(sr);
      start(_vel: number, _hz: number, retrig: boolean): void {
        if (!retrig) return;
        this.ph1 = 0.25; this.ph2 = 0.25; this.master = 0.25; this.n = 0; this.m2 = 0; this.x1 = 0; this.y1 = 0;
        this.e1 = env1.attack ? Math.max(0.02, env1.inc) : 1;
        this.e2 = env2.attack ? Math.max(0.02, env2.inc) : 1;
        this.f.reset();
      }
      tick(hz: number, o: Float32Array): void {
        if (this.n-- <= 0) {
          this.n = CTRL - 1;
          this.f.set(50 * Math.pow(360, cur.filter) + hz * 0.5, 0.3);
        }
        const d1 = hz / sr; const d2 = d1 * rat;
        const e2 = this.e2;
        const s2 = osc(this.ph2, d2, cur.wave2);
        // osc 1, phase-modulated by osc 2 one sample late (depth follows ENV 2), so
        // osc 1 always starts at its own start phase and the first sample is never 0
        const m2 = this.m2; this.m2 = e2 * s2;
        let p = this.ph1; let d = d1;
        switch (cross) {
          case 1: p += 0.08 * m2; break;
          case 2: p += 0.25 * m2; break;
          case 3: p += 0.8 * m2; break;
          case 6: d = d1 * (1 + 4 * e2); break;
          case 7: p += 1.2 * m2; break;
        }
        p -= Math.floor(p);
        let y1 = osc(p, d, cur.wave);
        if (cross === 4) y1 *= 1 - e2 + e2 * s2;
        else if (cross === 5) y1 *= 1 - e2 * 0.5 + e2 * 0.5 * s2;
        else if (cross === 7) y1 *= 1 - 0.5 * e2 + 0.5 * e2 * s2;
        const x = cur.xfade;
        const y = (1 - x) * y1 * this.e1 + x * s2 * e2;
        this.f.process(y);
        // DC blocker (ring and AM leave a constant term)
        const z = this.f.lp - this.x1 + dcR * this.y1;
        this.x1 = this.f.lp; this.y1 = z;
        o[0] = z; o[1] = z;
        // advance
        let n = this.ph1 + d;
        if (cross === 6) {
          // hard sync: osc 1 restarts each time the note-rate master wraps
          let m = this.master + d1;
          if (m >= 1) { m -= 1; n = m * (d / d1); }
          this.master = m;
        }
        this.ph1 = n - Math.floor(n);
        n = this.ph2 + d2; if (n >= 1) n -= 1; this.ph2 = n;
        if (env1.attack) { if (this.e1 < 1) this.e1 = Math.min(1, this.e1 + env1.inc); } else this.e1 *= env1.dec;
        if (env2.attack) { if (this.e2 < 1) this.e2 = Math.min(1, this.e2 + env2.inc); } else this.e2 *= env2.dec;
      }
    }
    return {
      param(id, v) {
        const u = clamp(v / 99, 0, 1);
        switch (id) {
          case 'cross': cross = clamp(Math.round(v), 0, 7); break;
          case 'env': env1.set(u, sr); break;
          case 'env2': env2.set(u, sr); break;
          case 'freq': rat = ratio(u); break;
          default: if (id in tgt) (tgt as Record<string, number>)[id] = u;
        }
        if (first) Object.assign(cur, tgt);
      },
      span(frames) {
        first = false;
        const a = 1 - Math.exp(-frames / (0.01 * sr));
        cur.xfade += (tgt.xfade - cur.xfade) * a;
        cur.wave += (tgt.wave - cur.wave) * a;
        cur.wave2 += (tgt.wave2 - cur.wave2) * a;
        cur.filter += (tgt.filter - cur.filter) * a;
      },
      voice: () => new Voice(),
    };
  },
});
