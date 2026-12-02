import { Noise, clamp, type ParamSpec } from '@wubl/device';
import { defineSynth, type VoiceCore } from '@wubl/op1/module';

/**
 * voltage: an "electric" synth. Three band-limited saws per voice, spread by
 * VOLT, ring-modulated by AMPERE, with ground noise riding on the wire. The
 * OP-1 guide gives the four labels only; the sound behind each one is inferred
 * from the labels and the screen (wire, ground lead, voltmeter, two knobs).
 *   Q AMPERE   modulation: crossfades from the saw stack to the ring product of
 *              the first two saws (metallic, clangy as they detune). Inferred.
 *   W GROUND   ground noise: noisy, mains-like buzz. Noise gated by the wave's
 *              own cycle (so it buzzes at the note) plus a 50 Hz hum with odd
 *              harmonics, as an ungrounded cable does.
 *   E FILTER   phase filter: each saw is summed with a copy of itself shifted
 *              in phase (0 .. half a cycle). The comb's notches sweep through
 *              the harmonics until, at the top, only the even ones are left
 *              (an octave up, thinner). Inferred from the voltmeter needle.
 *   R VOLT     detune of the second and third saws, 0 .. 40 cents, panned
 *              apart in stereo.
 */
export const params: readonly ParamSpec[] = [
  { id: 'ampere', name: 'AMPERE', min: 0, max: 99, default: 25, step: 1 },
  { id: 'ground', name: 'GROUND', min: 0, max: 99, default: 20, step: 1 },
  { id: 'phfilt', name: 'FILTER', min: 0, max: 99, default: 30, step: 1 },
  { id: 'volt', name: 'VOLT', min: 0, max: 99, default: 35, step: 1 },
];
export const T1 = ['ampere', 'ground', 'phfilt', 'volt'] as const;

const HUM = 50;

/** Falling band-limited saw at phase t (1 at t=0⁺, −1 at t=1⁻). */
function saw(t: number, dt: number): number {
  let s = 1 - 2 * t;
  if (t < dt) { const x = t / dt; s += x + x - x * x - 1; } else if (t > 1 - dt) { const x = (t - 1) / dt; s += x * x + x + x + 1; }
  return s;
}

export const definition = defineSynth({
  name: 'voltage',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  gain: 0.5,
  create(sr) {
    const tgt = { ampere: 0.25, ground: 0.2, phfilt: 0.3, volt: 0.35 };
    const cur = { ...tgt };
    let first = true;
    let up = 1; let down = 1; // detune ratios, per span
    const humInc = HUM / sr;
    const dcR = 1 - (2 * Math.PI * 12) / sr;
    const nzA = 1 - Math.exp((-2 * Math.PI * 3500) / sr);
    let seed = 0x7e1ec7ed;

    class Voice implements VoiceCore {
      p0 = 0; p1 = 0; p2 = 0; hum = 0; nz = 0; xl = 0; yl = 0; xr = 0; yr = 0;
      readonly noise = new Noise((seed = (seed * 1664525 + 1013904223) >>> 0));
      start(_vel: number, _hz: number, retrig: boolean): void {
        if (!retrig) return;
        this.p0 = 0.2; this.p1 = 0.56; this.p2 = 0.82; this.hum = 0.25; this.nz = 0; this.xl = 0; this.yl = 0; this.xr = 0; this.yr = 0;
      }
      tick(hz: number, o: Float32Array): void {
        const d0 = hz / sr; const d1 = d0 * up; const d2 = d0 * down;
        const sh = cur.phfilt * 0.5;
        // phase filter: each saw plus itself shifted by `sh` of a cycle
        let q = this.p0 + sh; if (q >= 1) q -= 1;
        const s0 = 0.5 * (saw(this.p0, d0) + saw(q, d0));
        q = this.p1 + sh; if (q >= 1) q -= 1;
        const s1 = 0.5 * (saw(this.p1, d1) + saw(q, d1));
        q = this.p2 + sh; if (q >= 1) q -= 1;
        const s2 = 0.5 * (saw(this.p2, d2) + saw(q, d2));
        // AMPERE: ring product of saws 0 and 1
        const a = cur.ampere;
        const ring = s0 * s1 * 1.6;
        const l = (1 - a) * (s0 + s1 * 0.8 + s2 * 0.5) * 0.55 + a * ring;
        const r = (1 - a) * (s0 + s1 * 0.5 + s2 * 0.8) * 0.55 + a * ring;
        // ground noise: buzzing noise gated by the first saw's cycle, and mains hum
        this.nz += nzA * (this.noise.next() - this.nz);
        const gate = this.p0 < 0.3 ? 1 : 0.25;
        const g = cur.ground;
        let gn = 0;
        if (g > 1e-3) {
          const hp = this.hum * 2 * Math.PI;
          const hum = Math.sin(hp) + 0.5 * Math.sin(3 * hp) + 0.25 * Math.sin(5 * hp);
          gn = g * (this.nz * gate * 1.4 + hum * 0.25 * g);
        }
        // DC blocker: the ring product of two saws has a constant term
        const xl = l + gn; const xr = r + gn;
        const yl = xl - this.xl + dcR * this.yl; const yr = xr - this.xr + dcR * this.yr;
        this.xl = xl; this.yl = yl; this.xr = xr; this.yr = yr;
        o[0] = yl; o[1] = yr;
        let n = this.p0 + d0; if (n >= 1) n -= 1; this.p0 = n;
        n = this.p1 + d1; if (n >= 1) n -= 1; this.p1 = n;
        n = this.p2 + d2; if (n >= 1) n -= 1; this.p2 = n;
        n = this.hum + humInc; if (n >= 1) n -= 1; this.hum = n;
      }
    }
    const detune = (): void => {
      const c = cur.volt * cur.volt * 40;
      up = Math.pow(2, c / 1200); down = Math.pow(2, (-0.7 * c) / 1200);
    };
    return {
      param(id, v) {
        const u = clamp(v / 99, 0, 1);
        if (id in tgt) (tgt as Record<string, number>)[id] = u;
        if (first) { Object.assign(cur, tgt); detune(); }
      },
      span(frames) {
        first = false;
        const a = 1 - Math.exp(-frames / (0.01 * sr));
        cur.ampere += (tgt.ampere - cur.ampere) * a;
        cur.ground += (tgt.ground - cur.ground) * a;
        cur.phfilt += (tgt.phfilt - cur.phfilt) * a;
        cur.volt += (tgt.volt - cur.volt) * a;
        detune();
      },
      voice: () => new Voice(),
    };
  },
});
