import { clamp, dbToGain, type DeviceDefinition, type ParamSpec } from '@wubl/device';

/**
 * fx-transient: a transient shaper. ATTACK makes hits punchier (+) or softer
 * (−); SUSTAIN brings tails, room and ring up (+) or dries them out (−). Level
 * independent: it reacts to how the signal moves, not to a threshold.
 *
 * One fast peak follower F (instant attack, 60 ms release) tracks the signal,
 * stereo-linked. Two followers derive from it: A rises slowly (15 ms) but falls
 * with F, so F/A > 1 only while the level is climbing, an onset; S rises with F
 * but falls slowly (400 ms), so S/F > 1 only while the level is decaying, a
 * tail. The gain is ATTACK × dB(F/A) + SUSTAIN × dB(S/F), clamped to
 * ±18 dB and smoothed over 1 ms. On a
 * steady tone both ratios sit near 0 dB, so the shaper leaves it alone.
 *
 * OUT trims; MIX blends with the dry signal (no latency, so no comb). MIX = 0
 * passes the input through unchanged.
 */

export const params: readonly ParamSpec[] = [
  { id: 'attack', name: 'ATTACK', min: -100, max: 100, default: 0, unit: '%' },
  { id: 'sustain', name: 'SUSTAIN', min: -100, max: 100, default: 0, unit: '%' },
  { id: 'out', name: 'OUT', min: -24, max: 12, default: 0, unit: 'dB', step: 0.1 },
  { id: 'mix', name: 'MIX', min: 0, max: 100, default: 100, unit: '%' },
];

/** dB of gain change at ±100 % per dB of the follower ratio. */
const ATTACK_SCALE = 1;
const SUSTAIN_SCALE = 1;
const LIMIT = 18;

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

/** Safety ceiling on the processed output: linear up to ±2, then a soft shoulder that never reaches the studio's ±4 limit. */
const guard = (x: number): number => {
  const a = x < 0 ? -x : x;
  if (a <= 2) return x;
  const y = 2 + 2 * Math.tanh((a - 2) / 2);
  return x < 0 ? -y : y;
};

export const definition: DeviceDefinition = {
  name: 'fx-transient',
  role: 'effect',
  color: '#FF6B1A',
  params,
  pages: [{ name: 'SHAPE', params: ['attack', 'sustain', 'out', 'mix'] }],
  create({ sampleRate: sr }) {
    const k = (ms: number): number => 1 - Math.exp(-1 / ((ms / 1000) * sr));
    const fRel = k(60); const aAtk = k(15); const sRel = k(400); const gSm = k(1);
    let F = 0; let A = 0; let S = 0; let gDb = 0;
    const att = new Ramp(0, 20, sr); const sus = new Ramp(0, 20, sr); const out = new Ramp(1, 20, sr); const mix = new Ramp(1, 20, sr);
    let started = false;
    const EPS = 1e-6;
    return {
      param(id, x) {
        switch (id) {
          case 'attack': att.set(clamp(x, -100, 100) / 100, !started); break;
          case 'sustain': sus.set(clamp(x, -100, 100) / 100, !started); break;
          case 'out': out.set(dbToGain(clamp(x, -24, 12)), !started); break;
          case 'mix': mix.set(clamp(x, 0, 100) / 100, !started); break;
        }
      },
      panic() { F = A = S = gDb = 0; },
      render(o, off, frames, ctx) {
        started = true;
        const inp = ctx.input;
        for (let i = 0; i < frames; i++) {
          const j = (off + i) * 2;
          const xl = inp ? inp[j]! : 0; const xr = inp ? inp[j + 1]! : 0;
          const a = Math.max(xl < 0 ? -xl : xl, xr < 0 ? -xr : xr);
          F = a > F ? a : F + (a - F) * fRel;
          A = F < A ? F : A + (F - A) * aAtk;
          S = F > S ? F : S + (F - S) * sRel;
          const at = att.next(); const su = sus.next(); const og = out.next(); const mx = mix.next();
          let want = 0;
          if (at !== 0) want += at * ATTACK_SCALE * 20 * Math.log10((F + EPS) / (A + EPS));
          if (su !== 0) want += su * SUSTAIN_SCALE * 20 * Math.log10((S + EPS) / (F + EPS));
          want = want > LIMIT ? LIMIT : want < -LIMIT ? -LIMIT : want;
          gDb += (want - gDb) * gSm;
          if (mx === 0 && mix.target === 0) { o[j] = xl; o[j + 1] = xr; continue; }
          const g = (gDb === 0 ? 1 : Math.pow(10, gDb / 20)) * og;
          o[j] = guard(xl + mx * (xl * g - xl)); o[j + 1] = guard(xr + mx * (xr * g - xr));
        }
      },
    };
  },
};
