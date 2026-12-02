import { clamp, type ParamSpec } from '@wubl/device';
import { defineSynth, type VoiceCore } from '@wubl/op1/module';

/**
 * phase: phase-distortion synthesis in the manner of the Casio CZ. A cosine is
 * read through a bent phase ramp, so the wave sharpens without any filter, and
 * a windowed "resonance" wave (the CZ trick for a filter sweep) is laid on top.
 * The OP-1 guide gives the four labels only; how each one bends the phase is
 * inferred from the screen's drawing (marked "inferred" below).
 *   Q PHASE   phase shift: the zero crossing moves later and the lower lobe
 *             shrinks (half-wave bending, so even harmonics and a hollow, reedy
 *             tone come in). Inferred from the blue trace.
 *   W DIST    distortion amount: the phase knee moves toward the start of the
 *             cycle, so the cosine bends toward a saw (brighter). This is the
 *             classic CZ "DCW" amount; it is band-limited by pitch.
 *   E FILTER  phase filter: the resonance wave's frequency, as a multiple of
 *             the note (1..12), and its share of the mix. The CZ "resonance"
 *             wave is a filter sweep made in the phase domain. Inferred.
 *   R TILT    phase tilt: the resonance wave chirps upward within each cycle
 *             (its frequency rises across the cycle), as the red chirp on the
 *             screen does. Inferred.
 */
export const params: readonly ParamSpec[] = [
  { id: 'shift', name: 'PHASE', min: 0, max: 99, default: 20, step: 1 },
  { id: 'dist', name: 'DIST', min: 0, max: 99, default: 55, step: 1 },
  { id: 'filter', name: 'FILTER', min: 0, max: 99, default: 35, step: 1 },
  { id: 'tilt', name: 'TILT', min: 0, max: 99, default: 30, step: 1 },
];
export const T1 = ['shift', 'dist', 'filter', 'tilt'] as const;

const TAU = Math.PI * 2;

export const definition = defineSynth({
  name: 'phase',
  params,
  t1: T1,
  surface: { w: 480, h: 240 },
  gain: 0.3,
  create(sr) {
    // targets (set by param) and smoothed values (moved once per span)
    const tgt = { shift: 0.2, dist: 0.55, filter: 0.35, tilt: 0.3 };
    const cur = { ...tgt };
    let first = true;
    const dcR = 1 - (TAU * 12) / sr; // DC blocker pole, ~12 Hz

    class Voice implements VoiceCore {
      ph = 0; x1 = 0; y1 = 0;
      start(_vel: number, _hz: number, retrig: boolean): void {
        if (!retrig) return;
        this.ph = 0; this.x1 = 0; this.y1 = 0;
      }
      tick(hz: number, o: Float32Array): void {
        const dt = hz / sr;
        const ph = this.ph;
        const q = cur.shift; const w = cur.dist;
        // the knee: where the bent phase reaches the half cycle. Kept a few samples wide.
        const lim = Math.min(0.45, 2.5 * dt + 0.01);
        let k = 0.5 - 0.47 * w + 0.28 * q * (1 - w);
        k = k < lim ? lim : k > 1 - lim ? 1 - lim : k;
        const bent = ph < k ? (0.5 * ph) / k : 0.5 + (0.5 * (ph - k)) / (1 - k);
        let pd = -Math.cos(TAU * bent);
        if (pd < 0) pd *= 1 - 0.85 * q;
        // resonance wave: a sine at m × the note, chirping up by tilt, windowed by a falling ramp
        const tilt = cur.tilt * 1.5;
        let m = 1 + cur.filter * 11;
        const mMax = 0.33 / (dt * (1 + 2 * tilt));
        if (m > mMax) m = mMax < 1 ? 1 : mMax;
        const res = (1 - ph) * Math.sin(TAU * m * ph * (1 + tilt * ph));
        const rm = 0.2 + 0.8 * cur.filter;
        const x = pd * (1 - 0.6 * rm) + res * rm * 1.1;
        // DC blocker (the bent lobes are not symmetric)
        const y = x - this.x1 + dcR * this.y1;
        this.x1 = x; this.y1 = y;
        let n = ph + dt; if (n >= 1) n -= 1;
        this.ph = n;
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
        cur.shift += (tgt.shift - cur.shift) * a;
        cur.dist += (tgt.dist - cur.dist) * a;
        cur.filter += (tgt.filter - cur.filter) * a;
        cur.tilt += (tgt.tilt - cur.tilt) * a;
      },
      voice: () => new Voice(),
    };
  },
});
